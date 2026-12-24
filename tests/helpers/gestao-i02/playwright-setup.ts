import { startGestaoI02Harness } from "./harness.js";

export default async function startGestaoI02PlaywrightFixture(): Promise<() => Promise<void>> {
  const harness = await startGestaoI02Harness();
  return () => harness.close();
}
