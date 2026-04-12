import { TradingEngine, loadSeedData } from "./trading-engine";

declare global {
  var __PINPREDICT_ENGINE__: TradingEngine | undefined;
  var __PINPREDICT_TEST_ENGINE__: TradingEngine | undefined;
}

export function getEngine(): TradingEngine {
  if (globalThis.__PINPREDICT_TEST_ENGINE__) {
    return globalThis.__PINPREDICT_TEST_ENGINE__;
  }

  if (!globalThis.__PINPREDICT_ENGINE__) {
    globalThis.__PINPREDICT_ENGINE__ = new TradingEngine({
      ...loadSeedData(),
      autoStart: process.env.NODE_ENV !== "test",
    });
  }

  return globalThis.__PINPREDICT_ENGINE__;
}

export function setEngineForTests(engine?: TradingEngine): void {
  globalThis.__PINPREDICT_TEST_ENGINE__ = engine;
}
