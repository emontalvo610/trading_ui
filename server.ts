import http from "node:http";

import next from "next";
import { WebSocketServer, type WebSocket } from "ws";

import { getEngine } from "./src/lib/server/engine-singleton";
import type { DeltaMessage, SubscribeMessage } from "./src/lib/types";

interface SocketSubscription {
  selectedFixtureId: string | null;
  includeActiveWorkspace: boolean;
}

interface ChannelState {
  seq: number;
  log: DeltaMessage[];
}

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST ?? "0.0.0.0";
const port = Number(process.env.PORT ?? 3000);

const app = next({
  dev,
  dir: process.cwd(),
  hostname,
  port,
});

const handle = app.getRequestHandler();
const engine = getEngine();

await app.prepare();
engine.start();

const server = http.createServer((request, response) => {
  void handle(request, response);
});

const wss = new WebSocketServer({ noServer: true });
const subscriptions = new Map<WebSocket, SocketSubscription>();
const channels = new Map<string, ChannelState>();
const CHANNEL_REPLAY_WINDOW_MAX_MESSAGES = 6000;

const unsubscribe = engine.subscribe((event) => {
  const messageByChannel = new Map<string, DeltaMessage>();

  for (const socket of wss.clients) {
    if (socket.readyState !== 1) {
      continue;
    }

    const subscription = subscriptions.get(socket);
    if (!subscription) {
      continue;
    }

    if (!shouldSendMessage(event.message, subscription)) {
      continue;
    }

    const key = getChannelKey(subscription);
    let channelMessage = messageByChannel.get(key);
    if (!channelMessage) {
      channelMessage = appendChannelMessage(key, event.message);
      messageByChannel.set(key, channelMessage);
    }

    socket.send(JSON.stringify(channelMessage));
  }
});

wss.on("connection", (socket) => {
  if (dev) {
    console.log("> WebSocket client connected");
  }

  socket.on("message", (raw) => {
    const payload = safeParse(raw.toString());
    if (!isSubscribeMessage(payload)) {
      socket.send(JSON.stringify(engine.getResyncRequired("invalid_subscribe_payload")));
      return;
    }

    const subscription: SocketSubscription = {
      selectedFixtureId: payload.selectedFixtureId,
      includeActiveWorkspace: payload.includeActiveWorkspace,
    };
    subscriptions.set(socket, subscription);

    const channel = getOrCreateChannel(getChannelKey(subscription));
    let helloSeq = channel.seq;
    let replayMessages: DeltaMessage[] = [];

    if (payload.clientSeq !== -1) {
      const replay = getChannelMessagesSince(subscription, payload.clientSeq);
      if (!replay) {
        socket.send(JSON.stringify(engine.getResyncRequired("sequence_too_old")));
        return;
      }

      replayMessages = replay;
      helloSeq = Math.min(payload.clientSeq, channel.seq);
    }

    const hello = getHelloMessage(subscription, helloSeq);
    socket.send(JSON.stringify(hello));

    for (const message of replayMessages) {
      socket.send(JSON.stringify(message));
    }
  });

  socket.on("close", () => {
    subscriptions.delete(socket);
    if (dev) {
      console.log("> WebSocket client disconnected");
    }
  });
});

server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
  if (url.pathname !== "/ws") {
    return;
  }

  wss.handleUpgrade(request, socket, head, (client) => {
    wss.emit("connection", client, request);
  });
});

server.listen(port, hostname, () => {
  const displayHost = hostname === "0.0.0.0" ? "localhost" : hostname;
  console.log(`> PinPredict dashboard ready on http://${displayHost}:${port}`);
});

const shutdown = () => {
  unsubscribe();
  engine.stop();
  wss.close();
  server.close(() => {
    process.exit(0);
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function safeParse(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function isSubscribeMessage(value: unknown): value is SubscribeMessage {
  if (!value || typeof value !== "object") {
    return false;
  }

  const payload = value as Partial<SubscribeMessage>;
  return (
    payload.type === "subscribe" &&
    typeof payload.clientSeq === "number" &&
    (typeof payload.selectedFixtureId === "string" ||
      payload.selectedFixtureId === null) &&
    typeof payload.includeActiveWorkspace === "boolean"
  );
}

function shouldSendMessage(
  message: DeltaMessage,
  subscription: SocketSubscription,
): boolean {
  if (message.type === "workspace_active_delta") {
    return subscription.includeActiveWorkspace;
  }

  if (message.type === "fixture_orders_delta") {
    return subscription.selectedFixtureId === message.fixtureId;
  }

  return true;
}

function getChannelKey(subscription: SocketSubscription): string {
  return `${subscription.selectedFixtureId ?? "__all__"}::${
    subscription.includeActiveWorkspace ? "active" : "fixture_only"
  }`;
}

function getOrCreateChannel(key: string): ChannelState {
  let state = channels.get(key);
  if (!state) {
    state = {
      seq: 0,
      log: [],
    };
    channels.set(key, state);
  }

  return state;
}

function appendChannelMessage(key: string, message: DeltaMessage): DeltaMessage {
  const channel = getOrCreateChannel(key);
  const nextSeq = channel.seq + 1;
  channel.seq = nextSeq;

  const resequencedMessage = {
    ...message,
    seq: nextSeq,
    prevSeq: nextSeq - 1,
  } as DeltaMessage;

  channel.log.push(resequencedMessage);
  if (channel.log.length > CHANNEL_REPLAY_WINDOW_MAX_MESSAGES) {
    channel.log.splice(0, channel.log.length - CHANNEL_REPLAY_WINDOW_MAX_MESSAGES);
  }

  return resequencedMessage;
}

function getHelloMessage(subscription: SocketSubscription, seqOverride?: number) {
  const base = engine.getHelloMessage();
  const channel = getOrCreateChannel(getChannelKey(subscription));
  return {
    ...base,
    seq: seqOverride ?? channel.seq,
  };
}

function getChannelMessagesSince(
  subscription: SocketSubscription,
  seq: number,
): DeltaMessage[] | null {
  const channel = getOrCreateChannel(getChannelKey(subscription));
  if (seq < 0 || channel.log.length === 0) {
    return [];
  }

  if (seq >= channel.seq) {
    return [];
  }

  const oldestSeq = channel.log[0]?.seq ?? channel.seq;
  if (seq < oldestSeq - 1) {
    return null;
  }

  return channel.log.filter((message) => message.seq > seq);
}
