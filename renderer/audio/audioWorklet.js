// Converts Float32 audio frames to 16-bit PCM and posts them in ~100 ms batches.
//
// process() runs once per 128-sample render quantum. Posting every quantum means
// ~125 IPC messages/sec per source at 16 kHz; batching cuts that to ~10/sec while
// adding at most one batch (~100 ms) of latency, which streaming STT tolerates well.
const BATCH_MS = 100;

class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.inputSampleRate = sampleRate; // MeetingMode creates the context at 16 kHz
    this.targetSampleRate = 16000;
    this.ratio = this.inputSampleRate / this.targetSampleRate;
    this.batchSamples = Math.round((this.targetSampleRate * BATCH_MS) / 1000);
    this.batch = new Int16Array(this.batchSamples);
    this.batchIndex = 0;
    this.acc = 0;
    this.accCount = 0;
    this.phase = 0;
    this.port.onmessage = (event) => {
      if (event.data === "flush") this.flush();
    };
  }

  flush() {
    if (this.batchIndex === 0) return;
    const out = this.batch.slice(0, this.batchIndex);
    this.batchIndex = 0;
    this.port.postMessage(out.buffer, [out.buffer]);
  }

  push(sample) {
    const s = sample > 1 ? 1 : sample < -1 ? -1 : sample;
    this.batch[this.batchIndex++] = s < 0 ? s * 0x8000 : s * 0x7fff;
    if (this.batchIndex === this.batchSamples) this.flush();
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];

    if (this.ratio === 1) {
      for (let i = 0; i < channel.length; i++) this.push(channel[i]);
    } else {
      // Fallback when the context is not 16 kHz: average each window of input
      // samples (a cheap low-pass) instead of picking one, which reduces aliasing.
      // The fractional position carries across quanta so no samples are lost.
      for (let i = 0; i < channel.length; i++) {
        this.acc += channel[i];
        this.accCount += 1;
        this.phase += 1;
        if (this.phase >= this.ratio) {
          this.push(this.acc / this.accCount);
          this.acc = 0;
          this.accCount = 0;
          this.phase -= this.ratio;
        }
      }
    }
    return true;
  }
}

registerProcessor("pcm-processor", PCMProcessor);
