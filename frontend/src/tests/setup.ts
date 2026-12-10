import "@testing-library/jest-dom/vitest";

// Prevent JSDOM canvas not-implemented noise when axe-core checks icon ligatures.
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  value: () => null,
});
