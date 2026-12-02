import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("App", () => {
  it("renders the cheaperdrive heading inside main", () => {
    const html = renderToString(<App />);
    expect(html).toContain("<main>");
    expect(html).toContain("<h1>cheaperdrive</h1>");
  });
});
