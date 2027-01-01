import { readSyncs, writeSync } from "./handlers";
export const GET = readSyncs(false);
export const POST = writeSync("create");
