// A small expression language for equation driven curves, read without eval: numbers, + - * / ^, parentheses, the
// variables of the curve (x, or t) and the functions of the SolidWorks equations (sin, cos, tan, sec, cosec, cotan,
// arcsin, arccos, atn, arcsec, arccosec, arccotan, abs, exp, log (natural), sqr (square root), int, sgn) plus common
// spellings (sqrt, ln, asin, acos, atan, arctan, log10) and the constant pi. Angles are radians.

type Fn = (a: number) => number;

const FUNCTIONS: Record<string, Fn> = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    sec: (a) => 1 / Math.cos(a), cosec: (a) => 1 / Math.sin(a), cotan: (a) => 1 / Math.tan(a),
    arcsin: Math.asin, arccos: Math.acos, atn: Math.atan, arcsec: (a) => Math.acos(1 / a), arccosec: (a) => Math.asin(1 / a),
    arccotan: (a) => Math.PI / 2 - Math.atan(a),
    abs: Math.abs, exp: Math.exp, log: Math.log, sqr: Math.sqrt, int: Math.trunc, sgn: Math.sign,
    sqrt: Math.sqrt, ln: Math.log, asin: Math.asin, acos: Math.acos, atan: Math.atan, arctan: Math.atan, log10: Math.log10,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
};

const CONSTANTS: Record<string, number> = { pi: Math.PI };

export type Compiled = (vars: Record<string, number>) => number;

type Node = (v: Record<string, number>) => number;

/** Lengths in mm and angles in degrees per unit a number may carry (100in + 3mm). */
export const EXPRESSION_UNITS: Record<string, number> = {
    mm: 1, cm: 10, m: 1000, um: 0.001, in: 25.4, ft: 304.8, deg: 1, rad: 180 / Math.PI,
};

const TRIG_IN = new Set(['sin', 'cos', 'tan', 'sec', 'cosec', 'cotan']);
const TRIG_OUT = new Set(['arcsin', 'arccos', 'atn', 'arcsec', 'arccosec', 'arccotan', 'asin', 'acos', 'atan', 'arctan']);

export interface ExpressionOptions {
    /** Trigonometric functions take and give degrees (equations of the model); else radians (equation curves). */
    degrees?: boolean;
    /** A number may carry a unit, written against it: 3mm, 100in, 45deg. The value is then in mm or degrees. */
    units?: boolean;
}

/**
 * The expression as a function of its variables, or an error saying where it went wrong. A variable may be written
 * bare or in double quotes ("wall"), in any case; `variables` are given in lower case.
 */
export function compileExpression(
    source: string, variables: readonly string[], options: ExpressionOptions = {},
): { f: Compiled } | { error: string } {
    const text = source.replace(/\s+/g, ' ').trim();
    const toRad = Math.PI / 180;
    const fnOf = (word: string): Fn => {
        const fn = FUNCTIONS[word];
        if (!options.degrees) {
            return fn;
        }
        return TRIG_IN.has(word) ? (a) => fn(a * toRad) : TRIG_OUT.has(word) ? (a) => fn(a) / toRad : fn;
    };
    let i = 0;
    const fail = (what: string): never => {
        throw new Error(i < text.length ? `${what} at “${text.slice(i, i + 8)}”` : `${what} at the end`);
    };
    const space = () => {
        while (text[i] === ' ') {
            i += 1;
        }
    };
    const peek = () => {
        space();
        return text[i];
    };
    const atom = (): Node => {
        const c = peek();
        if (c === '(') {
            i += 1;
            const inner = expr();
            if (peek() !== ')') {
                fail('A closing bracket is missing');
            }
            i += 1;
            return inner;
        }
        const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(i));
        if (num) {
            i += num[0].length;
            let value = Number(num[0]);
            const unit = options.units ? /^[a-z]+/i.exec(text.slice(i))?.[0].toLowerCase() : undefined;
            if (unit && unit in EXPRESSION_UNITS) {
                i += unit.length;
                value *= EXPRESSION_UNITS[unit];
            }
            return () => value;
        }
        if (c === '"') {
            const end = text.indexOf('"', i + 1);
            if (end < 0) {
                fail('A closing quote is missing');
            }
            const quoted = text.slice(i + 1, end).trim().toLowerCase();
            if (!variables.includes(quoted)) {
                fail(`Unknown name “${text.slice(i + 1, end)}”`);
            }
            i = end + 1;
            return (v) => v[quoted];
        }
        const name = /^[a-z_][a-z0-9_]*/i.exec(text.slice(i));
        if (name) {
            const word = name[0].toLowerCase();
            const start = i;
            i += name[0].length;
            if (peek() === '(' && FUNCTIONS[word]) {
                i += 1;
                const arg = expr();
                if (peek() !== ')') {
                    fail('A closing bracket is missing');
                }
                i += 1;
                const fn = fnOf(word);
                return (v) => fn(arg(v));
            }
            if (variables.includes(word)) {
                return (v) => v[word];
            }
            if (word in CONSTANTS) {
                const value = CONSTANTS[word];
                return () => value;
            }
            i = start;
            fail(FUNCTIONS[word] ? `${word} needs its argument in brackets`
                : variables.length && variables.length <= 3 ? `Unknown name “${name[0]}” (use ${variables.join(' or ')})` : `Unknown name “${name[0]}”`);
        }
        return fail(c === undefined ? 'Something is missing' : 'Unexpected text');
    };
    const unary = (): Node => {
        const c = peek();
        if (c === '-' || c === '+') {
            i += 1;
            const inner = unary();
            return c === '-' ? (v) => -inner(v) : inner;
        }
        return power();
    };
    const power = (): Node => {
        const base = atom();
        if (peek() === '^') {
            i += 1;
            // Right to left, and above the sign of what follows: 2^-1 is a half.
            const exponent = unary();
            return (v) => base(v) ** exponent(v);
        }
        return base;
    };
    const term = (): Node => {
        let left = unary();
        for (let c = peek(); c === '*' || c === '/'; c = peek()) {
            i += 1;
            const right = unary();
            const l = left;
            left = c === '*' ? (v) => l(v) * right(v) : (v) => l(v) / right(v);
        }
        return left;
    };
    const expr = (): Node => {
        let left = term();
        for (let c = peek(); c === '+' || c === '-'; c = peek()) {
            i += 1;
            const right = term();
            const l = left;
            left = c === '+' ? (v) => l(v) + right(v) : (v) => l(v) - right(v);
        }
        return left;
    };
    try {
        if (!text) {
            return { error: 'The equation is empty.' };
        }
        const f = expr();
        if (peek() !== undefined) {
            fail('Unexpected text');
        }
        return { f };
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

/**
 * Names an expression keeps for itself: its functions and constants. A unit is no such name: it only counts written
 * against a number (2m is two metres, 2 * m twice the variable m).
 */
export function reservedName(word: string): boolean {
    const w = word.toLowerCase();
    return w in FUNCTIONS || w in CONSTANTS;
}

/** A constant expression (a range end such as "2*pi"), or null. */
export function constantValue(source: string): number | null {
    const r = compileExpression(source, []);
    if ('error' in r) {
        return null;
    }
    const v = r.f({});
    return Number.isFinite(v) ? v : null;
}
