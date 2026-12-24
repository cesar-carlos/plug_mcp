import { startGestaoQ01Harness } from "./harness.js";
import { gestaoQ01ServicesAvailable } from "./resources.js";

export default async function startGestaoQ01PlaywrightFixture(): Promise<() => Promise<void>> {
  if (!gestaoQ01ServicesAvailable()) {
    return async () => undefined;
  }
  const harness = await startGestaoQ01Harness();
  return () => harness.close();
}
