import { describe, expect, it } from "vitest";
import { effectOverlayTop } from "./effectsLayout";

describe("effectOverlayTop", () => {
  it("places overlays below the measured sticky header", () => {
    expect(effectOverlayTop(180)).toBe(192);
    expect(effectOverlayTop(180)).toBeGreaterThan(180);
  });

  it("uses a safe fallback before the header height is measured", () => {
    expect(effectOverlayTop(0)).toBe(188);
    expect(effectOverlayTop(Number.NaN)).toBe(188);
  });
});
