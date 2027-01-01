const SSL_REQUEST = 80_877_103;

interface Wire {
  readonly url: string;
  readonly trips: () => number;
  readonly mostInFlight: () => number;
  readonly reset: () => void;
  readonly stop: () => void;
}

interface Peer {
  lastSender: "client" | "server";
  waiting: Uint8Array[];
  upstream: Bun.Socket<undefined> | null;
  readonly fromClient: (bytes: Uint8Array) => readonly string[];
  readonly fromServer: (bytes: Uint8Array) => readonly string[];
}

function messageKinds(startsWithType: boolean) {
  let rest = Buffer.alloc(0);
  let typed = startsWithType;
  return (bytes: Uint8Array): readonly string[] => {
    rest = Buffer.concat([rest, bytes]);
    const kinds: string[] = [];
    for (;;) {
      const head = typed ? 1 : 0;
      if (rest.length < head + 4) return kinds;
      const length = rest.readInt32BE(head);
      if (rest.length < head + length) return kinds;
      if (typed) kinds.push(String.fromCharCode(rest[0] ?? 0));
      else typed = rest.readInt32BE(4) !== SSL_REQUEST;
      rest = rest.subarray(head + length);
    }
  };
}

export function watchWire(databaseUrl: string): Wire {
  const database = new URL(databaseUrl);
  let trips = 0;
  let inFlight = 0;
  let mostInFlight = 0;
  const proxy = Bun.listen<Peer>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      async open(client) {
        client.data = {
          lastSender: "server",
          waiting: [],
          upstream: null,
          fromClient: messageKinds(false),
          fromServer: messageKinds(true),
        };
        const upstream = await Bun.connect<undefined>({
          hostname: database.hostname,
          port: Number(database.port),
          socket: {
            data(_socket, bytes) {
              client.data.lastSender = "server";
              inFlight -= client.data
                .fromServer(bytes)
                .filter((kind) => kind === "Z").length;
              client.write(new Uint8Array(bytes));
            },
            close: () => {
              client.end();
            },
          },
        });
        for (const bytes of client.data.waiting.splice(0))
          upstream.write(bytes);
        client.data.upstream = upstream;
      },
      data(client, bytes) {
        if (client.data.lastSender === "server") trips += 1;
        client.data.lastSender = "client";
        inFlight += client.data
          .fromClient(bytes)
          .filter((kind) => kind === "S" || kind === "Q").length;
        mostInFlight = Math.max(mostInFlight, inFlight);
        const copy = new Uint8Array(bytes);
        if (client.data.upstream === null) client.data.waiting.push(copy);
        else client.data.upstream.write(copy);
      },
      close(client) {
        client.data.upstream?.end();
      },
    },
  });
  const address = new URL(databaseUrl);
  address.port = String(proxy.port);
  address.searchParams.set("sslmode", "disable");
  return {
    url: address.href,
    trips: () => trips,
    mostInFlight: () => mostInFlight,
    reset: () => {
      trips = 0;
      inFlight = 0;
      mostInFlight = 0;
    },
    stop: () => {
      proxy.stop(true);
    },
  };
}
