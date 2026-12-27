declare module 'virtual:features' {
  // oxlint-disable-next-line typescript/consistent-type-imports -- この形の宣言の中では、ほかの書き方で読み込めない
  export const scenarios: readonly import('../steps.ts').Scenario[];
}
