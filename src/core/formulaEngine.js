const PLACEHOLDER_RE = /\{([^}]+)\}/g

class FormulaError extends Error {
  constructor(message) {
    super(message)
    this.name = 'FormulaError'
  }
}

export function extractPlaceholders(formula) {
  const placeholders = []
  let match
  while ((match = PLACEHOLDER_RE.exec(formula)) !== null) {
    const col = match[1].trim()
    if (!placeholders.includes(col)) placeholders.push(col)
  }
  return placeholders
}

export function calculateFormula(formula, rowData) {
  try {
    let expr = formula
    const tokens = []

    expr = expr.replace(PLACEHOLDER_RE, (_, col) => {
      const key = col.trim()
      const raw = rowData[key]
      const value = (raw === '' || raw === null || raw === undefined) ? 0 : raw
      const num = Number(value)
      if (isNaN(num)) {
        throw new FormulaError(`列 "${key}" 的值 "${value}" 不是有效数字`)
      }
      tokens.push({ col: key, raw: value, num })
      return ` ${num} `
    })

    const result = evaluateArithmetic(expr)
    return { success: true, value: result, tokens }
  } catch (err) {
    if (err instanceof FormulaError) {
      return { success: false, error: err.message, value: null }
    }
    return { success: false, error: `公式语法错误: ${err.message}`, value: null }
  }
}

function evaluateArithmetic(expr) {
  const tokens = tokenize(expr)
  const parser = new Parser(tokens)
  const result = parser.parseExpression()
  if (parser.pos < parser.tokens.length) {
    throw new FormulaError(`表达式在位置 ${parser.pos} 有未预期的内容`)
  }
  return result
}

function tokenize(expr) {
  const tokens = []
  let i = 0
  while (i < expr.length) {
    const ch = expr[i]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++
      continue
    }
    if ('+*/()'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch })
      i++
      continue
    }
    if (ch === '-') {
      const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null
      const isUnary = !prev || (prev.type === 'OP' && prev.value !== ')')
      if (isUnary) {
        i++
        while (i < expr.length && expr[i] === ' ') i++
        let numStr = '-'
        while (i < expr.length && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) {
          numStr += expr[i]
          i++
        }
        tokens.push({ type: 'NUM', value: numStr })
        continue
      }
      tokens.push({ type: 'OP', value: ch })
      i++
      continue
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = ''
      while (i < expr.length && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) {
        numStr += expr[i]
        i++
      }
      tokens.push({ type: 'NUM', value: numStr })
      continue
    }
    throw new FormulaError(`表达式包含无效字符: "${ch}"`)
  }
  return tokens
}

class Parser {
  constructor(tokens) {
    this.tokens = tokens
    this.pos = 0
  }

  peek() { return this.tokens[this.pos] }
  consume() { return this.tokens[this.pos++] }
  expect(type) {
    const t = this.peek()
    if (!t || t.type !== type) throw new FormulaError(`期望 ${type}，但位置 ${this.pos} 是 "${t?.value}"`)
    return this.consume()
  }

  parseExpression() {
    let left = this.parseTerm()
    while (this.peek() && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value
      const right = this.parseTerm()
      left = op === '+' ? left + right : left - right
    }
    return left
  }

  parseTerm() {
    let left = this.parseFactor()
    while (this.peek() && (this.peek().value === '*' || this.peek().value === '/')) {
      const op = this.consume().value
      const right = this.parseFactor()
      if (op === '/' && right === 0) throw new FormulaError('除数不能为零')
      left = op === '*' ? left * right : left / right
    }
    return left
  }

  parseFactor() {
    if (!this.peek()) throw new FormulaError('表达式不完整')
    if (this.peek().value === '(') {
      this.consume()
      const val = this.parseExpression()
      this.expect('OP')
      if (this.tokens[this.pos - 1].value !== ')') throw new FormulaError('缺少右括号 ")"')
      return val
    }
    this.expect('NUM')
    return parseFloat(this.tokens[this.pos - 1].value)
  }
}

export { FormulaError }
