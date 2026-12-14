/**
 * Pure JavaScript mathematical expression tokenizer, recursive-descent parser,
 * and precision formatter for the Bootstrap 5 Calculator.
 */

const CONSTANTS = {
  'π': Math.PI,
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'sqrt',
  'log',
  'ln',
  'abs',
]);

/**
 * Normalizes display operators into canonical math symbols before tokenizing.
 * @param {string} expr
 * @returns {string}
 */
export function normalizeExpression(expr) {
  return String(expr)
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/√/g, 'sqrt')
    .trim();
}

/**
 * Tokenizes a mathematical expression string.
 * @param {string} rawExpr
 * @returns {Array<{type: string, value: string | number}>}
 */
function tokenize(rawExpr) {
  const expr = normalizeExpression(rawExpr);
  if (!expr) {
    throw new Error('Empty expression');
  }

  const tokens = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Number literal (including scientific notation like 1.5e-4)
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let hasDot = false;

      while (i < expr.length && (/[0-9]/.test(expr[i]) || expr[i] === '.')) {
        if (expr[i] === '.') {
          if (hasDot) {
            throw new Error('Invalid number format');
          }
          hasDot = true;
        }
        numStr += expr[i];
        i += 1;
      }

      if (numStr === '.') {
        throw new Error('Invalid number format');
      }

      // Optional exponent part (e.g. 1e+10 or 2.5E-3)
      if (i < expr.length && (expr[i] === 'e' || expr[i] === 'E')) {
        const nextChar = expr[i + 1];
        const afterNext = expr[i + 2];
        if (
          /[0-9]/.test(nextChar || '') ||
          ((nextChar === '+' || nextChar === '-') && /[0-9]/.test(afterNext || ''))
        ) {
          numStr += expr[i];
          i += 1;
          if (expr[i] === '+' || expr[i] === '-') {
            numStr += expr[i];
            i += 1;
          }
          while (i < expr.length && /[0-9]/.test(expr[i])) {
            numStr += expr[i];
            i += 1;
          }
        }
      }

      const value = Number(numStr);
      if (Number.isNaN(value)) {
        throw new Error('Invalid number');
      }
      tokens.push({ type: 'number', value });
      continue;
    }

    // Identifiers (functions or constants) and pi symbol
    if (ch === 'π' || /[a-zA-Z]/.test(ch)) {
      if (ch === 'π') {
        tokens.push({ type: 'constant', value: 'π' });
        i += 1;
        continue;
      }

      let ident = '';
      while (i < expr.length && /[a-zA-Z]/.test(expr[i])) {
        ident += expr[i].toLowerCase();
        i += 1;
      }

      if (FUNCTIONS.has(ident)) {
        tokens.push({ type: 'function', value: ident });
      } else if (Object.prototype.hasOwnProperty.call(CONSTANTS, ident)) {
        tokens.push({ type: 'constant', value: ident });
      } else {
        throw new Error(`Unknown identifier: ${ident}`);
      }
      continue;
    }

    if ('+-*/^%!'.includes(ch)) {
      tokens.push({ type: 'operator', value: ch });
      i += 1;
      continue;
    }

    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i += 1;
      continue;
    }

    throw new Error(`Unexpected character: ${ch}`);
  }

  return injectImplicitMultiplication(tokens);
}

/**
 * Inserts implicit '*' operators where mathematically implied (e.g., 2(3), 2π, )( ).
 * @param {Array<{type: string, value: string | number}>} tokens
 */
function injectImplicitMultiplication(tokens) {
  const result = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const prev = tokens[i - 1];
    const curr = tokens[i];

    if (prev && curr) {
      const prevIsValueEnd =
        prev.type === 'number' ||
        prev.type === 'constant' ||
        (prev.type === 'paren' && prev.value === ')') ||
        (prev.type === 'operator' && (prev.value === '%' || prev.value === '!'));

      const currIsValueStart =
        curr.type === 'number' ||
        curr.type === 'constant' ||
        curr.type === 'function' ||
        (curr.type === 'paren' && curr.value === '(');

      if (prevIsValueEnd && currIsValueStart) {
        result.push({ type: 'operator', value: '*' });
      }
    }

    result.push(curr);
  }
  return result;
}

/**
 * Computes factorial for non-negative integers.
 * @param {number} n
 * @returns {number}
 */
function factorial(n) {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error('Domain error');
  }
  if (n > 170) {
    throw new Error('Value overflow');
  }
  let res = 1;
  for (let i = 2; i <= n; i += 1) {
    res *= i;
  }
  return res;
}

/**
 * Evaluates a mathematical expression string with proper precedence.
 * @param {string} rawExpr
 * @param {'DEG' | 'RAD'} angleUnit
 * @returns {{ ok: true, value: number, formatted: string } | { ok: false, error: string }}
 */
export function evaluateExpression(rawExpr, angleUnit = 'DEG') {
  try {
    const tokens = tokenize(rawExpr);
    let pos = 0;

    function peek() {
      return tokens[pos];
    }

    function consume() {
      const tok = tokens[pos];
      pos += 1;
      return tok;
    }

    function parseExpression() {
      let left = parseTerm();
      while (peek() && peek().type === 'operator' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parsePower();
      while (peek() && peek().type === 'operator' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parsePower();
        if (op === '/') {
          if (right === 0) {
            throw new Error('Cannot divide by zero');
          }
          left = left / right;
        } else {
          left = left * right;
        }
      }
      return left;
    }

    function parsePower() {
      const base = parseUnary();
      if (peek() && peek().type === 'operator' && peek().value === '^') {
        consume();
        const exponent = parsePower(); // right-associative
        const powered = Math.pow(base, exponent);
        if (Number.isNaN(powered)) {
          throw new Error('Domain error');
        }
        return powered;
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().type === 'operator' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const val = parseUnary();
        return op === '-' ? -val : val;
      }
      return parsePostfix();
    }

    function parsePostfix() {
      let val = parsePrimary();
      while (peek() && peek().type === 'operator' && (peek().value === '%' || peek().value === '!')) {
        const op = consume().value;
        if (op === '%') {
          val = val / 100;
        } else if (op === '!') {
          val = factorial(val);
        }
      }
      return val;
    }

    function applyFunction(fnName, arg) {
      const toRad = angleUnit === 'DEG' ? Math.PI / 180 : 1;
      const fromRad = angleUnit === 'DEG' ? 180 / Math.PI : 1;

      switch (fnName) {
        case 'sin': {
          // Snap exact multiples of 180 deg to 0
          if (angleUnit === 'DEG' && Math.abs(arg % 180) === 0) return 0;
          return Math.sin(arg * toRad);
        }
        case 'cos': {
          if (angleUnit === 'DEG' && Math.abs(arg % 180) === 90) return 0;
          return Math.cos(arg * toRad);
        }
        case 'tan': {
          if (angleUnit === 'DEG' && Math.abs(arg % 180) === 90) {
            throw new Error('Domain error');
          }
          return Math.tan(arg * toRad);
        }
        case 'asin': {
          if (arg < -1 || arg > 1) throw new Error('Domain error');
          return Math.asin(arg) * fromRad;
        }
        case 'acos': {
          if (arg < -1 || arg > 1) throw new Error('Domain error');
          return Math.acos(arg) * fromRad;
        }
        case 'atan':
          return Math.atan(arg) * fromRad;
        case 'sqrt': {
          if (arg < 0) throw new Error('Domain error');
          return Math.sqrt(arg);
        }
        case 'log': {
          if (arg <= 0) throw new Error('Domain error');
          return Math.log10(arg);
        }
        case 'ln': {
          if (arg <= 0) throw new Error('Domain error');
          return Math.log(arg);
        }
        case 'abs':
          return Math.abs(arg);
        default:
          throw new Error('Unknown function');
      }
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) {
        throw new Error('Invalid expression');
      }

      if (tok.type === 'number') {
        consume();
        return Number(tok.value);
      }

      if (tok.type === 'constant') {
        consume();
        return CONSTANTS[String(tok.value)];
      }

      if (tok.type === 'function') {
        const fnName = String(consume().value);
        if (peek() && peek().type === 'paren' && peek().value === '(') {
          consume();
          const arg = parseExpression();
          if (peek() && peek().type === 'paren' && peek().value === ')') {
            consume();
          }
          return applyFunction(fnName, arg);
        }
        // Allow sin 30 without parens
        const arg = parseUnary();
        return applyFunction(fnName, arg);
      }

      if (tok.type === 'paren' && tok.value === '(') {
        consume();
        if (peek() && peek().type === 'paren' && peek().value === ')') {
          throw new Error('Invalid expression');
        }
        const val = parseExpression();
        if (peek() && peek().type === 'paren' && peek().value === ')') {
          consume();
        }
        return val;
      }

      throw new Error('Invalid expression');
    }

    const rawResult = parseExpression();
    if (pos < tokens.length) {
      throw new Error('Invalid expression');
    }

    if (!Number.isFinite(rawResult)) {
      throw new Error('Value overflow');
    }

    const cleaned = cleanFloatingPoint(rawResult);
    return {
      ok: true,
      value: cleaned,
      formatted: formatNumber(cleaned),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid expression';
    return {
      ok: false,
      error: message,
    };
  }
}

/**
 * Cleans IEEE-754 floating-point drift (e.g., 0.1 + 0.2 -> 0.3).
 * @param {number} num
 * @returns {number}
 */
export function cleanFloatingPoint(num) {
  if (Object.is(num, -0) || Math.abs(num) < 1e-15) {
    return 0;
  }
  return Number.parseFloat(num.toPrecision(12));
}

/**
 * Formats a numeric value cleanly for display while preserving precision.
 * @param {number} num
 * @returns {string}
 */
export function formatNumber(num) {
  const cleaned = cleanFloatingPoint(num);
  if (cleaned === 0) return '0';

  const absVal = Math.abs(cleaned);
  if (absVal >= 1e12 || (absVal > 0 && absVal < 1e-8)) {
    return cleaned.toExponential(6).replace(/\.?0+e/, 'e');
  }

  const str = String(cleaned);
  const [intPart, decPart] = str.split('.');
  const formattedInt = Number(intPart).toLocaleString('en-US');
  return decPart !== undefined ? `${formattedInt}.${decPart}` : formattedInt;
}
