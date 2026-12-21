// Keep the installed hook and CI entry point on the same D7 implementation.
if (require.main === module) {
  require("./spec-approve.cjs").main();
}
