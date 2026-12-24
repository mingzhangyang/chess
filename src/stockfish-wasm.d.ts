// stockfish.wasm ships no types. stockfishWasmAdapter.ts validates the factory
// at runtime, so keep the import opaque here.
declare module 'stockfish.wasm' {
  const factory: unknown;
  export default factory;
}
