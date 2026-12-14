import test from "node:test";
import assert from "node:assert/strict";
import { getInstrumentMetadata } from "../../build/instrumentMetadata.js";

test("instrument metadata uses an explicit registry and leaves unknown symbols unresolved", () => {
  assert.deepEqual(getInstrumentMetadata("OANDA:USDJPY"), { pip_size: 0.01, tick_size: 0.001, quote_currency: "JPY", source: "configured_registry" });
  assert.deepEqual(getInstrumentMetadata("OANDA:XAUUSD"), { pip_size: null, tick_size: 0.001, quote_currency: "USD", source: "configured_registry" });
  for (const symbol of ["OTHER:GBPJPY", "GBPJPY", "FX_IDC:GBPJPY1!", "FXTF:GBPJPY.CFD", "toString"]) {
    assert.deepEqual(getInstrumentMetadata(symbol), { pip_size: null, tick_size: null, quote_currency: null, source: "unavailable" });
  }
});

test("GBPJPY pip and quote currency are shared without copying OANDA's tick size", () => {
  for (const feed of ["FX_IDC", "FXTF"]) {
    assert.deepEqual(getInstrumentMetadata(feed + ":GBPJPY"), {
      pip_size: 0.01, tick_size: null, quote_currency: "JPY", source: "configured_registry",
    });
  }
  assert.equal(getInstrumentMetadata("OANDA:GBPJPY").tick_size, 0.001);
});
