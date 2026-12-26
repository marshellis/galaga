import { Room, Client } from "@colyseus/core";
import { GameState } from "shared/schemas/GameState";
import { PlayerState } from "shared/schemas/PlayerState";
import { InputEvent, JoinOptions } from "shared/types/events";
import { GameLoop } from "../game/GameLoop";
import { identify, Identity, ROOM } from "../auth/pass";
import { Watch } from "../../kit/pass";
import { limitClient, watchClient } from "../../kit/colyseus";
import {
  GamePhase,
  GameMode,
  CoopSubtype,
  CompetitiveSubtype,
  PlayerRole,
  ShooterShotType,
} from "shared/types/enums";

const TICK_MS = 1000 / 60;
const WORLD_W = 800;
const WORLD_H = 600;

const isOneOf = (names: object, v: unknown) => (Object.values(names) as unknown[]).includes(v);

export function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export class GalagaRoom extends Room<GameState> {
  private loop: GameLoop | null = null;
  private watches = new Map<string, Watch>(); // the parent's play-time limit, by sessionId

  // A message this room cannot use costs that message, not the server (without this, Colyseus lets the exception through).
  onUncaughtException(error: Error, methodName: string) {
    console.error(`${methodName}: ${error.message}`);
  }

  onCreate(options: JoinOptions = {}) {
    this.setState(new GameState());
    this.maxClients = 8;
    this.state.roomCode = generateRoomCode();
    // Only words the game knows: the state cannot hold anything that is not text.
    this.state.gameMode = isOneOf(GameMode, options.mode) ? options.mode! : GameMode.Cooperative;
    this.state.subType = isOneOf({ ...CoopSubtype, ...CompetitiveSubtype }, options.subType) ? options.subType! : CoopSubtype.SharedLives;
    this.setMetadata({ roomCode: this.state.roomCode });

    this.onMessage("set-role", (client: Client, data: { role: string }) => {
      const player = this.state.players.get(client.sessionId);
      if (player && isOneOf(PlayerRole, data.role)) player.role = data.role;
    });

    this.onMessage("set-shottype", (client: Client, data: { shotType: string }) => {
      const player = this.state.players.get(client.sessionId);
      if (player && player.role === PlayerRole.Shooter && isOneOf(ShooterShotType, data.shotType)) {
        player.shotType = data.shotType;
      }
    });

    this.onMessage("kick", (client: Client, data: { sessionId: string }) => {
      if (client.sessionId !== this.state.hostId) return;
      const target = this.clients.find(c => c.sessionId === data.sessionId);
      target?.leave(1000);
    });

    this.onMessage("input", (client: Client, input: InputEvent) => {
      if (input && typeof input === "object") this.loop?.handleInput(client.sessionId, input);
    });

    this.onMessage("renew", (client: Client, data: { pass?: unknown }) => {
      this.watches.get(client.sessionId)?.renew(data?.pass);
    });

    this.onMessage("start", (client: Client) => {
      if (client.sessionId !== this.state.hostId) return;
      if (this.state.phase !== GamePhase.Lobby) return;

      if (this.state.subType === CoopSubtype.SharedLives) {
        this.state.sharedLives = this.state.players.size * 3;
      }

      // Initialize RoleSpec players with hp=2
      if (this.state.subType === CoopSubtype.RoleSpecialization) {
        this.state.players.forEach(p => { p.hp = 2; });
      }

      if (this.state.subType === CompetitiveSubtype.Territory) {
        let zoneIndex = 0;
        this.state.players.forEach(p => { p.territoryZone = zoneIndex++; });
      }

      this.state.phase = GamePhase.Playing;
      this.lock();
      this.loop = new GameLoop(this.state);
    });

    this.setPatchRate(1000 / 60); // send state at 60 Hz to match simulation tick

    this.setSimulationInterval((dt: number) => {
      if (this.state.phase !== GamePhase.Playing) return;
      this.loop!.update(dt);
      if (this.loop!.isGameOver()) {
        if (this.state.gameMode === GameMode.Competitive) {
          this.loop!.resolveWinner();
        }
        this.state.phase = GamePhase.GameOver;
      }
    }, TICK_MS);
  }

  // Who is joining? The signed pass decides the name (see auth/pass.ts).
  onAuth(_client: Client, options: JoinOptions = {}): Identity {
    const id = identify(options);
    if (!id) throw new Error("sign-in-required");
    return id;
  }

  onJoin(client: Client, _options: JoinOptions, auth?: Identity) {
    limitClient(client);
    const player = new PlayerState();
    player.sessionId = client.sessionId;
    player.displayName = auth!.displayName;
    // A parent's play-time limit rides on the pass: when it expires, the player is removed.
    this.watches.set(client.sessionId, watchClient(client, auth!.who, { room: ROOM, secret: process.env.GAME_PASS_SECRET }));
    player.x = WORLD_W / 2;
    player.y = WORLD_H - 60;
    this.state.players.set(client.sessionId, player);

    if (this.state.hostId === "") {
      this.state.hostId = client.sessionId;
    }
  }

  onLeave(client: Client) {
    this.watches.get(client.sessionId)?.stop();
    this.watches.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (this.state.hostId === client.sessionId) {
      const next = this.clients.find(c => c.sessionId !== client.sessionId);
      this.state.hostId = next?.sessionId ?? "";
    }
  }
}
