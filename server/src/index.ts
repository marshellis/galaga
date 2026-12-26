import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { createServer } from "http";
import express from "express";
import { health, limitSockets } from "../kit/server";
import { GalagaRoom } from "./rooms/GalagaRoom";

const port = Number(process.env.PORT ?? 2567);
const app = express();
app.use(express.json());

const httpServer = createServer(app);
const transport = new WebSocketTransport({ server: httpServer });
limitSockets(transport["wss"]);
const gameServer = new Server({ transport });
app.get("/health", (_req, res) => res.json(health(transport["wss"].clients.size)));
gameServer.define("galaga", GalagaRoom);

httpServer.listen(port, () => console.log(`Server running on port ${port}`));
