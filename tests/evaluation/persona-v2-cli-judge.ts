import judge from "../../scripts/evaluation/judge.js";

// Use the real judge protocol, but never qualify a scripted HTTP response as model evidence.
export default { ...judge, kind: "harness" as const };
