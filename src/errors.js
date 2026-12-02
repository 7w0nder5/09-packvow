export class PackVowError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "PackVowError";
    this.code = code;
  }
}
