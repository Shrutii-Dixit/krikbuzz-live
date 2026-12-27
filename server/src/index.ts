import { app } from "./app";
import { env } from "./config/env";

app.listen(env.PORT, () => {
  console.log(`Krikbuzz Live server listening on port ${env.PORT}`);
});
