import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cloud,
  Copy,
  Delete,
  LogIn,
  LogOut,
  Moon,
  RotateCcw,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  type Timestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  cleanFloatingPoint,
  evaluateExpression,
  formatNumber,
} from './calculatorEngine.js';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from './firebase.ts';

interface HistoryEntry {
  id: string;
  expression: string;
  result: string;
  rawValue: number;
  angleUnit: 'DEG' | 'RAD';
  timestamp: string;
}

type CalcMode = 'standard' | 'scientific';
type AngleUnit = 'DEG' | 'RAD';
type ThemeMode = 'light' | 'dark';

const STORAGE_KEYS = {
  HISTORY: 'bs5_calc_history_v1',
  THEME: 'bs5_calc_theme_v1',
  MODE: 'bs5_calc_mode_v1',
  ANGLE: 'bs5_calc_angle_v1',
};

const OPERATORS = ['+', '−', '×', '÷', '^'];

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [expression, setExpression] = useState<string>('0');
  const [previousEquation, setPreviousEquation] = useState<string>('');
  const [justEvaluated, setJustEvaluated] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pressedKey, setPressedKey] = useState<string | null>(null);

  const [mode, setMode] = useState<CalcMode>(() =>
    loadJson<CalcMode>(STORAGE_KEYS.MODE, 'standard')
  );
  const [angleUnit, setAngleUnit] = useState<AngleUnit>(() =>
    loadJson<AngleUnit>(STORAGE_KEYS.ANGLE, 'DEG')
  );
  const [theme, setTheme] = useState<ThemeMode>(() =>
    loadJson<ThemeMode>(STORAGE_KEYS.THEME, 'light')
  );
  const [localHistory, setLocalHistory] = useState<HistoryEntry[]>(() =>
    loadJson<HistoryEntry[]>(STORAGE_KEYS.HISTORY, [])
  );
  const [cloudHistory, setCloudHistory] = useState<HistoryEntry[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [cloudLoading, setCloudLoading] = useState<boolean>(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [firestoreNotice, setFirestoreNotice] = useState<string | null>(null);

  const history = user ? cloudHistory : localHistory;

  const displayScrollRef = useRef<HTMLDivElement | null>(null);

  // Sync Bootstrap 5.3 data-bs-theme and .dark class
  useEffect(() => {
    document.documentElement.setAttribute('data-bs-theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, JSON.stringify(theme));
    } catch {
      // ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.MODE, JSON.stringify(mode));
    } catch {
      // ignore
    }
  }, [mode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.ANGLE, JSON.stringify(angleUnit));
    } catch {
      // ignore
    }
  }, [angleUnit]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(localHistory));
    } catch {
      // ignore
    }
  }, [localHistory]);

  // Verify Firestore service reachability on mount
  useEffect(() => {
    let active = true;
    void testFirestoreConnection().then((status) => {
      if (active && !status.reachable && status.reason) {
        setFirestoreNotice(status.reason);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Firebase Auth readiness subscription
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setCloudError(null);
      if (!nextUser) {
        setCloudHistory([]);
        setCloudLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  // Firestore real-time subscription for signed-in user's calculation tape
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    const collectionPath = `users/${uid}/calculations`;
    setCloudLoading(true);
    setCloudError(null);

    const calculationsQuery = query(
      collection(db, 'users', uid, 'calculations'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );

    const unsubscribe = onSnapshot(
      calculationsQuery,
      (snapshot) => {
        const items: HistoryEntry[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data() as {
            expression?: string;
            result?: string;
            rawValue?: number;
            angleUnit?: 'DEG' | 'RAD';
            createdAt?: Timestamp | null;
          };
          const createdDate = data.createdAt?.toDate ? data.createdAt.toDate() : new Date();
          return {
            id: docSnap.id,
            expression: String(data.expression ?? ''),
            result: String(data.result ?? '0'),
            rawValue: typeof data.rawValue === 'number' ? data.rawValue : 0,
            angleUnit: data.angleUnit === 'RAD' ? 'RAD' : 'DEG',
            timestamp: createdDate.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            }),
          };
        });
        setCloudHistory(items);
        setCloudLoading(false);
      },
      (error) => {
        setCloudLoading(false);
        setCloudError(
          'Unable to sync calculation tape from Firestore. Check your security rules or connection.'
        );
        try {
          handleFirestoreError(error, OperationType.LIST, collectionPath);
        } catch {
          // Structured error already logged by handleFirestoreError
        }
      }
    );

    return unsubscribe;
  }, [authReady, user]);

  // Keep readout scrolled to the right when typing long expressions
  useEffect(() => {
    if (displayScrollRef.current) {
      displayScrollRef.current.scrollLeft = displayScrollRef.current.scrollWidth;
    }
  }, [expression]);

  // Live preview of the current expression when it contains an operator or function
  const livePreview = useMemo(() => {
    if (justEvaluated || errorMessage) return null;
    const hasOperation = /[+−×÷^%!()]|sin|cos|tan|sqrt|log|ln|abs|π|e/.test(expression);
    if (!hasOperation) return null;
    const res = evaluateExpression(expression, angleUnit);
    if (!res.ok) return null;
    return res.formatted;
  }, [expression, angleUnit, justEvaluated, errorMessage]);

  const flashKey = useCallback((keyLabel: string) => {
    setPressedKey(keyLabel);
    window.setTimeout(() => {
      setPressedKey((curr) => (curr === keyLabel ? null : curr));
    }, 110);
  }, []);

  const handleAllClear = useCallback(() => {
    setExpression('0');
    setPreviousEquation('');
    setJustEvaluated(false);
    setErrorMessage(null);
  }, []);

  const handleBackspace = useCallback(() => {
    setErrorMessage(null);
    if (justEvaluated) {
      setExpression('0');
      setPreviousEquation('');
      setJustEvaluated(false);
      return;
    }
    setExpression((prev) => {
      // Remove trailing function call tokens cleanly (e.g., "sin(", "sqrt(", "log(")
      const fnMatch = prev.match(/(asin|acos|atan|sqrt|sin|cos|tan|log|ln|abs)\($/);
      if (fnMatch) {
        const next = prev.slice(0, -fnMatch[0].length);
        return next.length > 0 ? next : '0';
      }
      if (prev.length <= 1) return '0';
      const next = prev.slice(0, -1);
      return next === '-' || next === '−' ? '0' : next;
    });
  }, [justEvaluated]);

  const appendDigit = useCallback(
    (digit: string) => {
      setErrorMessage(null);
      if (justEvaluated) {
        setExpression(digit === '.' ? '0.' : digit);
        setPreviousEquation('');
        setJustEvaluated(false);
        return;
      }

      setExpression((prev) => {
        if (digit === '.') {
          // Check current number segment after last operator or open paren
          const segments = prev.split(/[+−×÷^()]/);
          const currentSegment = segments[segments.length - 1] ?? '';
          if (currentSegment.includes('.')) return prev;
          if (currentSegment === '') return `${prev}0.`;
          return `${prev}.`;
        }

        if (prev === '0') {
          return digit;
        }
        return `${prev}${digit}`;
      });
    },
    [justEvaluated]
  );

  const appendOperator = useCallback(
    (op: string) => {
      setErrorMessage(null);
      setJustEvaluated(false);

      setExpression((prev) => {
        const lastChar = prev.slice(-1);
        if (OPERATORS.includes(lastChar)) {
          return `${prev.slice(0, -1)}${op}`;
        }
        if (lastChar === '(' && op !== '−') {
          return prev;
        }
        return `${prev}${op}`;
      });
    },
    []
  );

  const appendToken = useCallback(
    (token: string, replaceWhenZero = true) => {
      setErrorMessage(null);
      if (justEvaluated) {
        setExpression(token);
        setPreviousEquation('');
        setJustEvaluated(false);
        return;
      }
      setExpression((prev) => {
        if (replaceWhenZero && prev === '0') {
          return token;
        }
        return `${prev}${token}`;
      });
    },
    [justEvaluated]
  );

  const appendPostfix = useCallback(
    (symbol: '%' | '!') => {
      setErrorMessage(null);
      setJustEvaluated(false);
      setExpression((prev) => {
        const last = prev.slice(-1);
        if (OPERATORS.includes(last) || last === '(') {
          return prev;
        }
        return `${prev}${symbol}`;
      });
    },
    []
  );

  const handleNegate = useCallback(() => {
    setErrorMessage(null);
    if (justEvaluated) {
      setJustEvaluated(false);
      setPreviousEquation('');
    }
    setExpression((prev) => {
      if (prev === '0') return '0';
      // If pure single number, toggle leading minus
      if (/^-?[0-9]+(\.[0-9]+)?$/.test(prev)) {
        return prev.startsWith('-') ? prev.slice(1) : `-${prev}`;
      }
      if (prev.startsWith('−(') && prev.endsWith(')')) {
        return prev.slice(2, -1);
      }
      return `−(${prev})`;
    });
  }, [justEvaluated]);

  const recordCalculation = useCallback(
    async (
      exprText: string,
      formattedResult: string,
      numericValue: number,
      unit: AngleUnit
    ) => {
      const safeExpr = exprText.trim().slice(0, 300);
      const safeResult = formattedResult.trim().slice(0, 100);
      if (!safeExpr || !safeResult || !Number.isFinite(numericValue)) return;

      if (user) {
        const collectionPath = `users/${user.uid}/calculations`;
        try {
          await addDoc(collection(db, 'users', user.uid, 'calculations'), {
            ownerId: user.uid,
            expression: safeExpr,
            result: safeResult,
            rawValue: numericValue,
            angleUnit: unit,
            createdAt: serverTimestamp(),
          });
          setCloudError(null);
        } catch (error) {
          setCloudError(
            'Could not save calculation to Firestore. Verify Firestore is enabled and rules allow writes.'
          );
          try {
            handleFirestoreError(error, OperationType.CREATE, collectionPath);
          } catch {
            // Logged by handleFirestoreError
          }
        }
        return;
      }

      setLocalHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          expression: safeExpr,
          result: safeResult,
          rawValue: numericValue,
          angleUnit: unit,
          timestamp: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
        ...prev.slice(0, 49),
      ]);
    },
    [user]
  );

  const handleDeleteEntry = useCallback(
    async (entryId: string) => {
      if (user) {
        const docPath = `users/${user.uid}/calculations/${entryId}`;
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'calculations', entryId));
          setCloudError(null);
        } catch (error) {
          setCloudError('Could not delete entry from Firestore.');
          try {
            handleFirestoreError(error, OperationType.DELETE, docPath);
          } catch {
            // Logged by handleFirestoreError
          }
        }
        return;
      }
      setLocalHistory((prev) => prev.filter((item) => item.id !== entryId));
    },
    [user]
  );

  const handleClearHistory = useCallback(async () => {
    if (user) {
      if (cloudHistory.length === 0) return;
      const collectionPath = `users/${user.uid}/calculations`;
      try {
        const batch = writeBatch(db);
        cloudHistory.forEach((entry) => {
          batch.delete(doc(db, 'users', user.uid, 'calculations', entry.id));
        });
        await batch.commit();
        setCloudError(null);
      } catch (error) {
        setCloudError('Could not clear calculation tape in Firestore.');
        try {
          handleFirestoreError(error, OperationType.DELETE, collectionPath);
        } catch {
          // Logged by handleFirestoreError
        }
      }
      return;
    }
    setLocalHistory([]);
  }, [user, cloudHistory]);

  const handleSignIn = useCallback(async () => {
    setAuthLoading(true);
    setCloudError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code = (error as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setCloudError(
          'Enable Google Sign-In under Authentication -> Sign-in method in Firebase Console.'
        );
      } else if (code === 'auth/unauthorized-domain') {
        setCloudError(
          `Add "${window.location.hostname}" to Authorized Domains in Firebase Authentication settings.`
        );
      } else if (code !== 'auth/popup-closed-by-user') {
        setCloudError('Google Sign-In failed. Check your Firebase Authentication configuration.');
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setCloudError(null);
    try {
      await signOut(auth);
    } catch {
      setCloudError('Could not sign out cleanly.');
    }
  }, []);

  const handleReciprocal = useCallback(() => {
    setErrorMessage(null);
    const res = evaluateExpression(expression, angleUnit);
    if (!res.ok) {
      setErrorMessage(res.error);
      return;
    }
    if (res.value === 0) {
      setErrorMessage('Cannot divide by zero');
      return;
    }
    const inverted = cleanFloatingPoint(1 / res.value);
    const formatted = formatNumber(inverted);
    setPreviousEquation(`1 ÷ (${expression}) =`);
    setExpression(String(inverted));
    setJustEvaluated(true);
    void recordCalculation(`1 ÷ (${expression})`, formatted, inverted, angleUnit);
  }, [expression, angleUnit, recordCalculation]);

  const handleSquare = useCallback(() => {
    setErrorMessage(null);
    const res = evaluateExpression(expression, angleUnit);
    if (!res.ok) {
      setErrorMessage(res.error);
      return;
    }
    const squared = cleanFloatingPoint(res.value * res.value);
    if (!Number.isFinite(squared)) {
      setErrorMessage('Value overflow');
      return;
    }
    const formatted = formatNumber(squared);
    setPreviousEquation(`(${expression})² =`);
    setExpression(String(squared));
    setJustEvaluated(true);
    void recordCalculation(`(${expression})^2`, formatted, squared, angleUnit);
  }, [expression, angleUnit, recordCalculation]);

  const handleEvaluate = useCallback(() => {
    const trimmed = expression.trim();
    if (!trimmed) return;

    const res = evaluateExpression(trimmed, angleUnit);
    if (!res.ok) {
      setErrorMessage(res.error);
      return;
    }

    setErrorMessage(null);
    setPreviousEquation(`${trimmed} =`);
    setExpression(String(res.value));
    setJustEvaluated(true);
    void recordCalculation(trimmed, res.formatted, res.value, angleUnit);
  }, [expression, angleUnit, recordCalculation]);

  const handleCopy = useCallback(async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1400);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }, []);

  const handleLoadSample = useCallback(() => {
    const sampleExpr = '(125 × 8) + 45';
    setExpression(sampleExpr);
    setPreviousEquation('');
    setJustEvaluated(false);
    setErrorMessage(null);
  }, []);

  // Full Keyboard Support
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const { key } = e;

      if (/^[0-9]$/.test(key)) {
        e.preventDefault();
        flashKey(key);
        appendDigit(key);
      } else if (key === '.') {
        e.preventDefault();
        flashKey('.');
        appendDigit('.');
      } else if (key === '+') {
        e.preventDefault();
        flashKey('+');
        appendOperator('+');
      } else if (key === '-') {
        e.preventDefault();
        flashKey('−');
        appendOperator('−');
      } else if (key === '*') {
        e.preventDefault();
        flashKey('×');
        appendOperator('×');
      } else if (key === '/') {
        e.preventDefault();
        flashKey('÷');
        appendOperator('÷');
      } else if (key === '^') {
        e.preventDefault();
        flashKey('^');
        appendOperator('^');
      } else if (key === '%') {
        e.preventDefault();
        flashKey('%');
        appendPostfix('%');
      } else if (key === '(' || key === ')') {
        e.preventDefault();
        flashKey(key);
        appendToken(key, key === '(');
      } else if (key === 'Enter' || key === '=') {
        e.preventDefault();
        flashKey('=');
        handleEvaluate();
      } else if (key === 'Backspace') {
        e.preventDefault();
        flashKey('BACK');
        handleBackspace();
      } else if (key === 'Escape' || key === 'Delete') {
        e.preventDefault();
        flashKey('AC');
        handleAllClear();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    appendDigit,
    appendOperator,
    appendPostfix,
    appendToken,
    flashKey,
    handleAllClear,
    handleBackspace,
    handleEvaluate,
  ]);

  const formattedDisplay = useMemo(() => {
    if (justEvaluated) {
      const num = Number(expression);
      if (!Number.isNaN(num) && Number.isFinite(num)) {
        return formatNumber(num);
      }
    }
    return expression;
  }, [expression, justEvaluated]);

  return (
    <div className="min-vh-100 d-flex flex-column">
      {/* Top Bar — 3-Zone Contract */}
      <header className="border-bottom" style={{ borderColor: 'var(--calc-border)', backgroundColor: 'var(--calc-surface)' }}>
        <div className="container-xl py-3 d-flex align-items-center justify-content-between gap-4">
          <a
            href="#workspace"
            className="text-decoration-none fw-bold fs-5 tracking-tight text-nowrap flex-shrink-0"
            style={{ color: 'var(--bs-body-color)' }}
          >
            Precision Calc
          </a>

          <nav className="d-none d-md-flex align-items-center gap-4 small fw-medium">
            <a href="#workspace" className="calc-nav-link text-nowrap flex-shrink-0">
              Calculator
            </a>
            <a href="#tape" className="calc-nav-link text-nowrap flex-shrink-0">
              History Tape
            </a>
            <a href="#shortcuts" className="calc-nav-link text-nowrap flex-shrink-0">
              Keyboard Shortcuts
            </a>
            <a href="#functions" className="calc-nav-link text-nowrap flex-shrink-0">
              Functions
            </a>
          </nav>

          <div className="flex-shrink-0">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              className="btn btn-sm d-inline-flex align-items-center gap-2 px-3 py-2 text-nowrap"
              style={{
                border: '1px solid var(--calc-border)',
                backgroundColor: 'var(--calc-key-fn-bg)',
                color: 'var(--bs-body-color)',
              }}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
            >
              {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
              <span>{theme === 'light' ? 'Dark Mode' : 'Light Mode'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main id="workspace" className="container-xl py-4 py-lg-5 flex-grow-1">
        <div className="row g-4 align-items-stretch">
          {/* Left Column: Calculator Instrument */}
          <div className="col-12 col-lg-7">
            <section className="calc-shell p-3 p-sm-4 h-100 d-flex flex-column" aria-label="Calculator">
              {/* Workspace Mode Toolbar */}
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="btn-group btn-group-sm" role="group" aria-label="Calculator mode">
                  <button
                    type="button"
                    onClick={() => setMode('standard')}
                    className={`btn calc-seg-btn px-3 py-1.5 fw-medium text-nowrap ${
                      mode === 'standard' ? 'is-active' : ''
                    }`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('scientific')}
                    className={`btn calc-seg-btn px-3 py-1.5 fw-medium text-nowrap ${
                      mode === 'scientific' ? 'is-active' : ''
                    }`}
                  >
                    Scientific
                  </button>
                </div>

                <div className="d-flex align-items-center gap-3">
                  {mode === 'scientific' && (
                    <div className="btn-group btn-group-sm" role="group" aria-label="Angle unit">
                      <button
                        type="button"
                        onClick={() => setAngleUnit('DEG')}
                        className={`btn calc-seg-btn px-2.5 py-1 fw-medium text-nowrap ${
                          angleUnit === 'DEG' ? 'is-active' : ''
                        }`}
                      >
                        DEG
                      </button>
                      <button
                        type="button"
                        onClick={() => setAngleUnit('RAD')}
                        className={`btn calc-seg-btn px-2.5 py-1 fw-medium text-nowrap ${
                          angleUnit === 'RAD' ? 'is-active' : ''
                        }`}
                      >
                        RAD
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Readout Display Panel */}
              <div className="calc-display-panel p-3 p-sm-4 mb-3">
                <div className="d-flex align-items-center justify-content-between gap-2 mb-1" style={{ minHeight: '22px' }}>
                  <span className="small text-nowrap" style={{ color: 'var(--calc-muted)' }}>
                    {mode === 'scientific' ? `Scientific · ${angleUnit}` : 'Standard'}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleCopy(formattedDisplay, 'display')}
                    className="btn btn-link btn-sm p-0 text-decoration-none d-inline-flex align-items-center gap-1 small text-nowrap"
                    style={{ color: 'var(--calc-muted)' }}
                    aria-label="Copy current display value"
                  >
                    {copiedId === 'display' ? (
                      <>
                        <Check size={14} className="text-success" />
                        <span className="text-success">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <div
                  className="calc-expression-scroll font-mono-tabular text-end small mb-1"
                  style={{ minHeight: '20px', color: 'var(--calc-muted)' }}
                >
                  {previousEquation || '\u00A0'}
                </div>

                <div
                  ref={displayScrollRef}
                  className="calc-readout font-mono-tabular fw-semibold text-end"
                  role="status"
                  aria-live="polite"
                >
                  {formattedDisplay}
                </div>

                <div
                  className="d-flex align-items-center justify-content-end mt-1"
                  style={{ minHeight: '22px' }}
                >
                  {errorMessage ? (
                    <span className="text-danger small fw-medium d-inline-flex align-items-center gap-1">
                      <AlertCircle size={14} />
                      <span>{errorMessage}</span>
                    </span>
                  ) : livePreview ? (
                    <span className="font-mono-tabular small" style={{ color: 'var(--calc-muted)' }}>
                      = {livePreview}
                    </span>
                  ) : (
                    <span className="small" style={{ color: 'var(--calc-muted)' }}>
                      &nbsp;
                    </span>
                  )}
                </div>
              </div>

              {/* Scientific Function Keypad */}
              {mode === 'scientific' && (
                <div className="row row-cols-5 g-2 mb-2">
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('sin(')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                    >
                      sin
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('cos(')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                    >
                      cos
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('tan(')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                    >
                      tan
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('√(')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                      aria-label="Square root"
                    >
                      √x
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={handleSquare}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                      aria-label="Square"
                    >
                      x²
                    </button>
                  </div>

                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('log(')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                    >
                      log
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('ln(')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                    >
                      ln
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendOperator('^')}
                      className={`btn calc-key calc-key-fn font-mono-tabular w-100 ${
                        pressedKey === '^' ? 'is-pressed' : ''
                      }`}
                      aria-label="Power"
                    >
                      xʸ
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('(', true)}
                      className={`btn calc-key calc-key-fn font-mono-tabular w-100 ${
                        pressedKey === '(' ? 'is-pressed' : ''
                      }`}
                    >
                      (
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken(')', false)}
                      className={`btn calc-key calc-key-fn font-mono-tabular w-100 ${
                        pressedKey === ')' ? 'is-pressed' : ''
                      }`}
                    >
                      )
                    </button>
                  </div>

                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('π')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                      aria-label="Pi"
                    >
                      π
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('e')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                      aria-label="Euler's number"
                    >
                      e
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendPostfix('!')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                      aria-label="Factorial"
                    >
                      n!
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={() => appendToken('abs(')}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                      aria-label="Absolute value"
                    >
                      |x|
                    </button>
                  </div>
                  <div className="col">
                    <button
                      type="button"
                      onClick={handleReciprocal}
                      className="btn calc-key calc-key-fn font-mono-tabular w-100"
                      aria-label="Reciprocal"
                    >
                      1/x
                    </button>
                  </div>
                </div>
              )}

              {/* Primary 4-Column Keypad */}
              <div className="row row-cols-4 g-2 mt-auto">
                {/* Row 1 */}
                <div className="col">
                  <button
                    type="button"
                    onClick={handleAllClear}
                    className={`btn calc-key calc-key-fn w-100 ${
                      pressedKey === 'AC' ? 'is-pressed' : ''
                    }`}
                  >
                    AC
                  </button>
                </div>
                <div className="col">
                  <button
                    type="button"
                    onClick={handleBackspace}
                    className={`btn calc-key calc-key-fn w-100 ${
                      pressedKey === 'BACK' ? 'is-pressed' : ''
                    }`}
                    aria-label="Backspace"
                  >
                    <Delete size={19} />
                  </button>
                </div>
                <div className="col">
                  <button
                    type="button"
                    onClick={() => appendPostfix('%')}
                    className={`btn calc-key calc-key-fn font-mono-tabular w-100 ${
                      pressedKey === '%' ? 'is-pressed' : ''
                    }`}
                    aria-label="Percent"
                  >
                    %
                  </button>
                </div>
                <div className="col">
                  <button
                    type="button"
                    onClick={() => appendOperator('÷')}
                    className={`btn calc-key calc-key-op font-mono-tabular w-100 ${
                      pressedKey === '÷' ? 'is-pressed' : ''
                    }`}
                    aria-label="Divide"
                  >
                    ÷
                  </button>
                </div>

                {/* Row 2 */}
                {['7', '8', '9'].map((digit) => (
                  <div className="col" key={digit}>
                    <button
                      type="button"
                      onClick={() => appendDigit(digit)}
                      className={`btn calc-key font-mono-tabular w-100 ${
                        pressedKey === digit ? 'is-pressed' : ''
                      }`}
                    >
                      {digit}
                    </button>
                  </div>
                ))}
                <div className="col">
                  <button
                    type="button"
                    onClick={() => appendOperator('×')}
                    className={`btn calc-key calc-key-op font-mono-tabular w-100 ${
                      pressedKey === '×' ? 'is-pressed' : ''
                    }`}
                    aria-label="Multiply"
                  >
                    ×
                  </button>
                </div>

                {/* Row 3 */}
                {['4', '5', '6'].map((digit) => (
                  <div className="col" key={digit}>
                    <button
                      type="button"
                      onClick={() => appendDigit(digit)}
                      className={`btn calc-key font-mono-tabular w-100 ${
                        pressedKey === digit ? 'is-pressed' : ''
                      }`}
                    >
                      {digit}
                    </button>
                  </div>
                ))}
                <div className="col">
                  <button
                    type="button"
                    onClick={() => appendOperator('−')}
                    className={`btn calc-key calc-key-op font-mono-tabular w-100 ${
                      pressedKey === '−' ? 'is-pressed' : ''
                    }`}
                    aria-label="Subtract"
                  >
                    −
                  </button>
                </div>

                {/* Row 4 */}
                {['1', '2', '3'].map((digit) => (
                  <div className="col" key={digit}>
                    <button
                      type="button"
                      onClick={() => appendDigit(digit)}
                      className={`btn calc-key font-mono-tabular w-100 ${
                        pressedKey === digit ? 'is-pressed' : ''
                      }`}
                    >
                      {digit}
                    </button>
                  </div>
                ))}
                <div className="col">
                  <button
                    type="button"
                    onClick={() => appendOperator('+')}
                    className={`btn calc-key calc-key-op font-mono-tabular w-100 ${
                      pressedKey === '+' ? 'is-pressed' : ''
                    }`}
                    aria-label="Add"
                  >
                    +
                  </button>
                </div>

                {/* Row 5 */}
                <div className="col">
                  <button
                    type="button"
                    onClick={handleNegate}
                    className="btn calc-key calc-key-fn font-mono-tabular w-100"
                    aria-label="Toggle sign"
                  >
                    +/−
                  </button>
                </div>
                <div className="col">
                  <button
                    type="button"
                    onClick={() => appendDigit('0')}
                    className={`btn calc-key font-mono-tabular w-100 ${
                      pressedKey === '0' ? 'is-pressed' : ''
                    }`}
                  >
                    0
                  </button>
                </div>
                <div className="col">
                  <button
                    type="button"
                    onClick={() => appendDigit('.')}
                    className={`btn calc-key font-mono-tabular w-100 ${
                      pressedKey === '.' ? 'is-pressed' : ''
                    }`}
                    aria-label="Decimal point"
                  >
                    .
                  </button>
                </div>
                <div className="col">
                  <button
                    type="button"
                    onClick={handleEvaluate}
                    className={`btn calc-key calc-key-equals font-mono-tabular w-100 ${
                      pressedKey === '=' ? 'is-pressed' : ''
                    }`}
                    aria-label="Equals"
                  >
                    =
                  </button>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Calculation History Tape */}
          <div className="col-12 col-lg-5" id="tape">
            <aside
              className="calc-shell p-3 p-sm-4 h-100 d-flex flex-column"
              aria-label="Calculation history"
            >
              <div
                className="d-flex align-items-center justify-content-between pb-3 border-bottom"
                style={{ borderColor: 'var(--calc-border)' }}
              >
                <div>
                  <h1 className="h6 fw-semibold mb-1">Calculation Tape</h1>
                  <div className="small" style={{ color: 'var(--calc-muted)' }}>
                    {history.length} {history.length === 1 ? 'entry' : 'entries'} ·{' '}
                    {user ? 'Synced to Firestore' : 'Saved locally'}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={history.length === 0}
                  onClick={() => void handleClearHistory()}
                  className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 text-nowrap"
                >
                  <Trash2 size={14} />
                  <span>Clear</span>
                </button>
              </div>

              {/* Firestore Sync / Auth Bar */}
              <div
                className="d-flex flex-wrap align-items-center justify-content-between gap-2 py-2 border-bottom"
                style={{ borderColor: 'var(--calc-border)' }}
              >
                {user ? (
                  <>
                    <div className="d-inline-flex align-items-center gap-2 small text-truncate" style={{ maxWidth: '230px' }}>
                      <Cloud size={14} className="text-success flex-shrink-0" />
                      <span className="text-truncate" title={user.email ?? user.uid}>
                        {user.displayName || user.email || 'Signed in'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="btn btn-link btn-sm p-0 text-decoration-none d-inline-flex align-items-center gap-1 small text-nowrap"
                      style={{ color: 'var(--calc-muted)' }}
                    >
                      <LogOut size={13} />
                      <span>Sign Out</span>
                    </button>
                  </>
                ) : (
                  <>
                    <span className="small d-inline-flex align-items-center gap-1" style={{ color: 'var(--calc-muted)' }}>
                      <Cloud size={14} />
                      <span>Firestore Cloud Sync</span>
                    </span>
                    <button
                      type="button"
                      disabled={!authReady || authLoading}
                      onClick={() => void handleSignIn()}
                      className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 px-2.5 py-1 text-nowrap"
                    >
                      <LogIn size={13} />
                      <span>{authLoading ? 'Signing in...' : 'Sign in with Google'}</span>
                    </button>
                  </>
                )}
              </div>

              {cloudError && (
                <div className="alert alert-danger d-flex align-items-start gap-2 small py-2 px-3 mt-2 mb-0" role="alert">
                  <AlertCircle size={15} className="flex-shrink-0 mt-1" />
                  <span>{cloudError}</span>
                </div>
              )}

              {!cloudError && firestoreNotice && (
                <div className="alert alert-warning d-flex align-items-start gap-2 small py-2 px-3 mt-2 mb-0" role="status">
                  <AlertCircle size={15} className="flex-shrink-0 mt-1" />
                  <span>{firestoreNotice}</span>
                </div>
              )}

              {cloudLoading && history.length === 0 ? (
                <div className="py-4">
                  <div className="placeholder-glow d-flex flex-column gap-3">
                    <span className="placeholder col-8 rounded" style={{ height: '18px' }} />
                    <span className="placeholder col-5 rounded align-self-end" style={{ height: '24px' }} />
                    <span className="placeholder col-7 rounded" style={{ height: '18px' }} />
                    <span className="placeholder col-4 rounded align-self-end" style={{ height: '24px' }} />
                  </div>
                </div>
              ) : history.length === 0 ? (
                <div className="flex-grow-1 d-flex flex-column align-items-center justify-content-center text-center py-5 px-3">
                  <RotateCcw size={28} className="mb-3" style={{ color: 'var(--calc-muted)' }} />
                  <h2 className="h6 fw-semibold mb-2">No calculations recorded yet</h2>
                  <p className="small mb-4" style={{ color: 'var(--calc-muted)', maxWidth: '30ch' }}>
                    Evaluate any expression to store its formula and result here for one-click reuse.
                  </p>
                  <button
                    type="button"
                    onClick={handleLoadSample}
                    className="btn btn-sm btn-outline-secondary px-3 py-2 text-nowrap"
                  >
                    Try Sample: (125 × 8) + 45
                  </button>
                </div>
              ) : (
                <ul className="list-group list-group-flush calc-tape-list mt-1">
                  {history.map((item) => (
                    <li
                      key={item.id}
                      className="list-group-item calc-tape-item px-2 py-3"
                    >
                      <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
                        <span className="small" style={{ color: 'var(--calc-muted)' }}>
                          {item.timestamp} · {item.angleUnit}
                        </span>
                        <div className="d-inline-flex align-items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleCopy(String(item.rawValue), item.id)}
                            className="btn btn-link btn-sm p-0 text-decoration-none d-inline-flex align-items-center gap-1 small"
                            style={{ color: 'var(--calc-muted)' }}
                            aria-label={`Copy result ${item.result}`}
                          >
                            {copiedId === item.id ? (
                              <>
                                <Check size={13} className="text-success" />
                                <span className="text-success">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy size={13} />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteEntry(item.id)}
                            className="btn btn-link btn-sm p-0 text-decoration-none d-inline-flex align-items-center"
                            style={{ color: 'var(--calc-muted)' }}
                            aria-label={`Delete calculation ${item.expression}`}
                            title="Delete entry"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </div>

                      <div className="d-flex flex-column align-items-end gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setExpression(item.expression);
                            setPreviousEquation('');
                            setJustEvaluated(false);
                            setErrorMessage(null);
                          }}
                          className="btn btn-link p-0 text-decoration-none font-mono-tabular small text-end w-100 text-truncate"
                          style={{ color: 'var(--calc-muted)' }}
                          title="Recall expression"
                        >
                          {item.expression}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExpression(String(item.rawValue));
                            setPreviousEquation(`${item.expression} =`);
                            setJustEvaluated(true);
                            setErrorMessage(null);
                          }}
                          className="btn btn-link p-0 text-decoration-none font-mono-tabular fs-5 fw-semibold text-end"
                          style={{ color: 'var(--bs-body-color)' }}
                          title="Recall result"
                        >
                          = {item.result}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          </div>
        </div>

        {/* Keyboard Shortcuts & Engine Reference */}
        <section className="row g-4 mt-2 pt-4 border-top" style={{ borderColor: 'var(--calc-border)' }}>
          <div className="col-12 col-md-6" id="shortcuts">
            <h2 className="h6 fw-semibold mb-3">Keyboard Shortcuts</h2>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr className="small" style={{ color: 'var(--calc-muted)' }}>
                    <th scope="col" className="fw-medium">Key</th>
                    <th scope="col" className="fw-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="small">
                  <tr>
                    <td className="font-mono-tabular">0–9, .</td>
                    <td>Enter digits and decimal point</td>
                  </tr>
                  <tr>
                    <td className="font-mono-tabular">+ − * / ^</td>
                    <td>Arithmetic operators and exponentiation</td>
                  </tr>
                  <tr>
                    <td className="font-mono-tabular">( ) %</td>
                    <td>Grouping parentheses and percentage</td>
                  </tr>
                  <tr>
                    <td className="font-mono-tabular">Enter / =</td>
                    <td>Evaluate expression and save to tape</td>
                  </tr>
                  <tr>
                    <td className="font-mono-tabular">Backspace / Esc</td>
                    <td>Delete last token or All Clear</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="col-12 col-md-6" id="functions">
            <h2 className="h6 fw-semibold mb-3">Parser Capabilities</h2>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr className="small" style={{ color: 'var(--calc-muted)' }}>
                    <th scope="col" className="fw-medium">Feature</th>
                    <th scope="col" className="fw-medium">Behavior</th>
                  </tr>
                </thead>
                <tbody className="small">
                  <tr>
                    <td className="fw-medium">Order of Operations</td>
                    <td>Parentheses, exponents, multiply/divide, add/subtract</td>
                  </tr>
                  <tr>
                    <td className="fw-medium">Implicit Multiplication</td>
                    <td className="font-mono-tabular">2(3+4) = 14, 2π = 6.28318530718</td>
                  </tr>
                  <tr>
                    <td className="fw-medium">Floating-Point Guard</td>
                    <td className="font-mono-tabular">0.1 + 0.2 = 0.3</td>
                  </tr>
                  <tr>
                    <td className="fw-medium">Scientific Mode</td>
                    <td>Trig (DEG/RAD), log10, ln, √, factorial, constants</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
