# Code style

These rules apply to all new code and to all code that a task changes.
The reference example is `admin/src/features/onboarding/formState.ts`.

## Comments

- Write comments in Simplified Technical English (STE):
  - Use short sentences. One sentence gives one idea.
  - Use the active voice and the present tense.
  - Use one word for one meaning. Do not use slang, idioms or abbreviations.
- Write each comment as a block, also for one line inside a function:

  ```ts
  /**
   * If the mapping is in progress, its result is not relevant.
   * Thus we stop the worker and start a new one.
   */
  ```

- A comment tells why the code does something. Do not repeat what the code says.

## Names

- Do not use one-letter names or short forms: `event`, not `e`; `mode`, not `m`; `index`, not `i`.
- A boolean name starts with `is`, `has`, `can` or `should`.
- A function name starts with a verb or tells what the function returns.

## Types

- Give each function its parameter types and its return type.
- Give a type to a local variable when the type is not obvious from the right side.
- Do not use `any`. Do not use `as` when a type guard can do the work.

## Enums, not strings

- A fixed set of values is an `enum` with string values: `PaymentsMode.Pelecard`, not `'pelecard'`.
- The enum value stays equal to the string in the database and in the i18n keys.
- Exception: `packages/ops` and `admin/server` run on Node type stripping (`erasableSyntaxOnly`),
  which refuses `enum`. In these two places use a const object with the same call syntax:

  ```ts
  export const PaymentsMode = { None: 'none', Pelecard: 'pelecard' } as const;
  export type PaymentsMode = (typeof PaymentsMode)[keyof typeof PaymentsMode];
  ```

## Layout

- Use 2 spaces for each level.
- Put one property on each line when an object has more than three properties or is nested.
- Always use braces with `if`, `for` and `while`. Put the body on its own line.
- Do not nest a ternary in a ternary. Use `if` with an early return, or a helper function.
- Keep a function small. If a function does three things, make three helper functions with clear names.
- Put an empty line between logical steps.
