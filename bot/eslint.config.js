// Enforces the decimal parse boundary (see src/util/decimal.ts).
import tseslint from 'typescript-eslint'

const FLOAT_CONVERSION_BANS = [
  // Narrow on purpose: Number.isSafeInteger / isFinite / isNaN / isInteger stay allowed.
  {
    selector: ":matches(CallExpression, NewExpression)[callee.type='Identifier'][callee.name='Number']",
    message: 'No Number(x) / new Number(x) in the bot: parse decimals with dec(), integers via zod in config.ts.',
  },
  {
    selector: "CallExpression[callee.type='Identifier'][callee.name=/^parse(Float|Int)$/]",
    message: 'No parseFloat/parseInt in the bot: use dec() / decInt().',
  },
  {
    selector:
      "CallExpression[callee.type='MemberExpression'][callee.object.name='Number'][callee.property.name=/^parse(Float|Int)$/]",
    message: 'No Number.parseFloat/parseInt in the bot: use dec() / decInt().',
  },
  {
    selector: "UnaryExpression[operator='+']",
    message: 'No unary + coercion in the bot.',
  },
  {
    selector: "CallExpression[callee.property.name='toNumber']",
    message: 'The bot never converts Dec to number; only the UI does, for display.',
  },
]

export default tseslint.config(
  { ignores: ['dist/**', 'src/exchange/mexc-spot/proto/generated/**'] },
  {
    files: ['src/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'decimal.js', message: 'Import Dec helpers from src/util/decimal.ts instead.' }] },
      ],
      'no-restricted-syntax': ['error', ...FLOAT_CONVERSION_BANS],
      'no-restricted-globals': [
        'error',
        { name: 'parseFloat', message: 'Use dec().' },
        { name: 'parseInt', message: 'Use decInt() or zod.' },
      ],
    },
  },
  {
    files: ['src/util/decimal.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
)
