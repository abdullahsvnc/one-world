// Mirror of the WorldCore constants, for UI text and bars.
// test/WorldCore.test.ts checks every value against the deployed contract, so a mismatch fails the tests.
export const RULES = {
  ENERGY_CAP: 20,
  ENERGY_REGEN_SECONDS: 5,
  REGION_MAX_RESERVE: 300,
  REGION_REGEN_SECONDS: 2,
  BASE_YIELD: 3,
  PICKAXE_YIELD: 6,
  PICKAXE_DURABILITY: 20,
  SWORD_IRON: 10,
  SWORD_WOOD: 2,
  PICKAXE_IRON: 3,
  PICKAXE_WOOD: 2,
  STARTER_GOLD: 40,
  STARTER_DAILY_CAP: 4000,
  BOSS_REWARD_PER_SWORD: 16,
  REWARD_DAILY_CAP: 12500,
  BOSS_BASE_HP: 5500,
  SWORD_DAMAGE: 25,
} as const;
