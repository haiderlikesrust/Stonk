/** Program ids the launch transaction is allowed to touch. Checked on the server and again in the browser. */
export const LAUNCHLAB_PROGRAM_ID = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj";
export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

export const LAUNCH_COMPUTE_UNITS = 600_000;
export const MAX_PRIORITY_MICRO_LAMPORTS = 5_000_000;

/** How Sigil's three modes map onto StonkFun's LaunchLab platforms. */
export const PLATFORM_KEY = {
  standard: "standard",
  "holder-rewards": "reward",
  community: "community",
} as const;
