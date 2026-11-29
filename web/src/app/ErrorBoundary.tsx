import { Component, type ErrorInfo, type ReactNode } from "react";
import { ErrorState } from "../ui";

interface Props {
  children: ReactNode;
  /** Reset the boundary when this changes (the route hash). */
  resetKey?: string;
  /** Full-page variant for the app root. */
  fullPage?: boolean;
}

interface State {
  error: unknown;
}

/** Catches render errors so one broken view never blanks the app; resets on navigation. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Keep the details for whoever is debugging, without showing them to the user.
    console.warn("View crashed", error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isChunk = this.state.error instanceof Error && /dynamically imported module|Loading chunk|Importing a module script failed/i.test(this.state.error.message);
    return (
      <div className={this.props.fullPage ? "flex min-h-dvh items-center justify-center bg-surface-1" : ""}>
        <ErrorState
          title={isChunk ? "The studio was updated" : "This screen hit a problem"}
          message={
            isChunk
              ? "A newer version of the studio is available. Reload the page to continue."
              : "Something on this screen failed to draw. Your data is safe. Try again, or go back to Home."
          }
          onRetry={() => (isChunk ? window.location.reload() : this.setState({ error: null }))}
        />
      </div>
    );
  }
}
