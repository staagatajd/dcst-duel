import { Decoder as SocketDecoder, Encoder, protocol } from "socket.io-parser";

export const MAX_SOCKET_PACKET_BYTES = 128 * 1024;

export class Decoder extends SocketDecoder {
  override add(packet: unknown): void {
    if (typeof packet !== "string" || packet[0] === "5" || packet[0] === "6") {
      throw new Error("Binary socket events are not supported");
    }
    super.add(packet);
  }
}

export { Encoder, protocol };
