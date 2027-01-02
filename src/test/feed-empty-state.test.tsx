import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({ query: vi.fn(), refetch: vi.fn() }));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("@/lib/settings", () => ({ useSettings: () => [{ sources: [] }] }));
vi.mock("@/lib/use-live-sources", () => ({ useLiveSources: mocks.query }));
vi.mock("@/components/LiveSourcesPanel", () => ({ SourcesStatus: () => null }));
vi.mock("@/components/OpportunityCard", () => ({ OpportunityCard: () => <div>فرصة</div> }));

import { Route } from "@/routes/feed";

function renderFeed(state = {}) {
  mocks.query.mockReturnValue({
    data: { items: [] }, isLoading: false, isError: false, isFetching: false,
    refetch: mocks.refetch, ...state,
  });
  const Feed = Route.options.component!;
  return render(<Feed />);
}

beforeEach(() => vi.clearAllMocks());

describe("Live feed empty state", () => {
  it("offers a refresh action when a successful feed has no opportunities", () => {
    renderFeed();
    expect(screen.getByRole("status")).toHaveTextContent("لا توجد فرص متاحة حالياً");
    fireEvent.click(screen.getByRole("button", { name: /^تحديث القائمة$/ }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it("disables refresh while an update is in progress", () => {
    renderFeed({ isFetching: true });
    const button = screen.getByRole("button", { name: /^تحديث القائمة$/ });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it.each([
    { isLoading: true, data: undefined },
    { isError: true },
    { data: undefined },
    { data: { items: [{ id: "existing-opportunity" }] } },
  ])("does not show an empty result for loading, errors, absent data or existing items: %j", (state) => {
    renderFeed(state);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});