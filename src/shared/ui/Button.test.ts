import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: function Link() {
    return null;
  },
}));

vi.mock("./Button.module.css", () => ({
  default: {},
}));

vi.mock("./Icon", () => ({
  Icon: () => null,
}));

import { ButtonLink } from "./Button";

describe("ButtonLink", () => {
  it("passa prefetch={false} di default", () => {
    const element = ButtonLink({ href: "/lega/export/players.csv", children: "CSV" });
    expect(element.props.href).toBe("/lega/export/players.csv");
    expect(element.props.prefetch).toBe(false);
  });
});
