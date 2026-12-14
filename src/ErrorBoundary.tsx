import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Application ErrorBoundary caught an error:', error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  public render() {
    if (this.state.hasError) {
      let displayDetail = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed && parsed.error) {
          displayDetail = `${parsed.error}${
            parsed.path ? ` (${parsed.operationType ?? 'operation'} on ${parsed.path})` : ''
          }`;
        }
      } catch {
        // non-JSON message
      }

      return (
        <div className="container py-5">
          <div className="calc-shell p-4 mx-auto" style={{ maxWidth: '540px' }}>
            <div className="d-flex align-items-center gap-2 text-danger mb-2">
              <AlertCircle size={20} />
              <h1 className="h5 fw-semibold mb-0">Database Connection Issue</h1>
            </div>
            <p className="small mb-3" style={{ color: 'var(--calc-muted)' }}>
              {displayDetail}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="btn btn-sm btn-outline-secondary px-3 py-2"
            >
              Return to Calculator
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
