import type { Server as SocketIOServer } from "socket.io";

/** The chat server, once it runs. Kept apart so routes and jobs can reach it without importing each other. */
export let chatIo: SocketIOServer | undefined;

export function setChatIo(io: SocketIOServer) {
  chatIo = io;
}
