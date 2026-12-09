// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StartupIntro } from "../../src/renderer/src/features/shell/StartupIntro.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("StartupIntro", () => {
  it("renders brand mark, wordmark, and subtitle", () => {
    const { container } = render(
      <StartupIntro playing={false} exiting={false} onSkip={vi.fn()} onExited={vi.fn()} />,
    );

    expect(container.querySelector(".startup-intro")).toBeInTheDocument();
    expect(container.querySelector(".butterfly-wing--left")).toBeInTheDocument();
    expect(container.querySelector(".butterfly-wing--right")).toBeInTheDocument();
    expect(container).toHaveTextContent("Aetherbound");
    expect(container).toHaveTextContent("故事，自此展开");
  });

  it("allows pointer click and keyboard skip only while playing and not exiting", () => {
    const onSkip = vi.fn();
    const { container, rerender } = render(
      <StartupIntro playing={false} exiting={false} onSkip={onSkip} onExited={vi.fn()} />,
    );

    const overlay = container.querySelector(".startup-intro")!;
    fireEvent.pointerDown(overlay);
    fireEvent.keyDown(window, { key: " " });
    expect(onSkip).not.toHaveBeenCalled();

    rerender(<StartupIntro playing exiting={false} onSkip={onSkip} onExited={vi.fn()} />);
    fireEvent.pointerDown(overlay);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onSkip).toHaveBeenCalledTimes(3);

    onSkip.mockClear();
    rerender(<StartupIntro playing exiting onSkip={onSkip} onExited={vi.fn()} />);
    fireEvent.pointerDown(overlay);
    fireEvent.keyDown(window, { key: " " });
    expect(onSkip).not.toHaveBeenCalled();
  });

  it("waits briefly behind the opaque veil on natural exit, then dissolves and notifies onExited once", () => {
    vi.useFakeTimers();
    const onExited = vi.fn();
    const { container, rerender } = render(
      <StartupIntro playing exiting={false} onSkip={vi.fn()} onExited={onExited} />,
    );

    rerender(<StartupIntro playing exiting onSkip={vi.fn()} onExited={onExited} />);
    const bf = container.querySelector(".startup-intro__butterfly") as HTMLElement;
    const veil = container.querySelector(".startup-intro__veil") as HTMLElement;
    expect(bf.dataset.dissolving).toBeUndefined();

    vi.advanceTimersByTime(350);
    expect(bf.dataset.dissolving).toBe("true");
    expect(veil.style.getPropertyValue("--mist-cx")).toMatch(/%$/);
    expect(veil.style.getPropertyValue("--mist-cy")).toMatch(/%$/);

    vi.advanceTimersByTime(1500);
    expect(onExited).toHaveBeenCalledOnce();
  });

  it("dissolves immediately without warm-up delay when skipped by user", () => {
    vi.useFakeTimers();
    const onSkip = vi.fn();
    const onExited = vi.fn();
    const { container, rerender } = render(
      <StartupIntro playing exiting={false} onSkip={onSkip} onExited={onExited} />,
    );

    fireEvent.pointerDown(container.querySelector(".startup-intro")!);
    expect(onSkip).toHaveBeenCalledOnce();

    rerender(<StartupIntro playing exiting onSkip={onSkip} onExited={onExited} />);
    const bf = container.querySelector(".startup-intro__butterfly") as HTMLElement;
    expect(bf.dataset.dissolving).toBe("true");

    vi.advanceTimersByTime(1500);
    expect(onExited).toHaveBeenCalledOnce();
  });
});
