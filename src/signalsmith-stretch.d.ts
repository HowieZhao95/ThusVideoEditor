declare module "signalsmith-stretch" {
  interface StretchNode extends AudioWorkletNode {
    schedule(options:{active?:boolean;input?:number;output:number;rate:number;semitones?:number}):Promise<unknown>;
    addBuffers(buffers: Float32Array[]): Promise<number>;
    start(options: { active: boolean; input: number; output: number; outputTime: number; rate: number; semitones: number }): Promise<unknown>;
  }
  function create(context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>;
  namespace create { let moduleUrl: string | undefined; }
  export default create;
}
