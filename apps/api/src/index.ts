import "./env.js";
import { createApp } from "./app.js";
import { assertLiveReady, mocksInUse } from "./providers.js";

assertLiveReady();

const app = createApp();
const port = process.env.PORT ? Number(process.env.PORT) : 4000;
app.listen(port, () => {
  console.log(`Ayudaan API listening on :${port}`);
  for (const m of mocksInUse) console.log(`  mock: ${m}`);
});
