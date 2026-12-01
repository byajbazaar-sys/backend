import { AudioTrackFormat } from '../enums';

/**
 * What an uploaded audio file really is, and how long it plays — read from its own bytes (no ffmpeg in the API).
 * MP3 (Xing / VBRI header or constant bitrate), AAC (ADTS), M4A / MP4 (moov → mvhd, with a sound track), WAV, Ogg
 * (Vorbis / Opus) and FLAC. The render worker reads the file again with ffmpeg; this is the check at upload time.
 */
export type AudioProbe = { format: AudioTrackFormat; durationSeconds: number } | { problem: string };

const NOT_AUDIO = 'is not an MP3, M4A, AAC, WAV, OGG or FLAC audio file';
const NO_LENGTH = 'could not be read to the end (its length is unknown) — export it again as MP3 or M4A';

export function probeAudio(data: Buffer): AudioProbe {
  if (!data || data.length < 16) return { problem: NOT_AUDIO };
  try {
    const ascii = (at: number, n: number) => data.toString('latin1', at, at + n);
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return measured('wav', wavSeconds(data));
    if (ascii(0, 4) === 'fLaC') return measured('flac', flacSeconds(data));
    if (ascii(0, 4) === 'OggS') return measured('ogg', oggSeconds(data));
    if (ascii(4, 4) === 'ftyp') return mp4(data);
    const start = ascii(0, 3) === 'ID3' ? id3End(data) : 0;
    const frame = findMpegFrame(data, start);
    if (frame?.kind === 'mp3') return measured('mp3', mp3Seconds(data, frame.offset));
    if (frame?.kind === 'aac') return measured('aac', adtsSeconds(data, frame.offset));
    return { problem: NOT_AUDIO };
  } catch {
    return { problem: NOT_AUDIO };
  }
}

function measured(format: AudioTrackFormat, seconds: number | null): AudioProbe {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return { problem: NO_LENGTH };
  return { format, durationSeconds: Math.round(seconds * 100) / 100 };
}

// ---------------------------------------------------------------- WAV

function wavSeconds(data: Buffer): number | null {
  let at = 12;
  let byteRate = 0;
  while (at + 8 <= data.length) {
    const id = data.toString('latin1', at, at + 4);
    const size = data.readUInt32LE(at + 4);
    if (id === 'fmt ' && at + 16 <= data.length) byteRate = data.readUInt32LE(at + 16);
    if (id === 'data') {
      if (!byteRate) return null;
      // Streamed WAVs leave the size 0 or 0xFFFFFFFF: what is there is the audio.
      const available = data.length - (at + 8);
      const bytes = size && size !== 0xffffffff ? Math.min(size, available) : available;
      return bytes / byteRate;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

// ---------------------------------------------------------------- FLAC

function flacSeconds(data: Buffer): number | null {
  // The first metadata block is always STREAMINFO.
  const info = 8;
  if ((data[4] & 0x7f) !== 0 || data.length < info + 18) return null;
  const rate = (data[info + 10] << 12) | (data[info + 11] << 4) | (data[info + 12] >> 4);
  const samples = (data[info + 13] & 0x0f) * 2 ** 32 + data.readUInt32BE(info + 14);
  return rate && samples ? samples / rate : null;
}

// ---------------------------------------------------------------- Ogg (Vorbis / Opus)

function oggSeconds(data: Buffer): number | null {
  const serial = data.readUInt32LE(14);
  const segments = data[26];
  const packet = 27 + segments;
  let rate = 0;
  let preSkip = 0;
  if (data.toString('latin1', packet, packet + 7) === '\x01vorbis') rate = data.readUInt32LE(packet + 12);
  else if (data.toString('latin1', packet, packet + 8) === 'OpusHead') {
    rate = 48000; // Opus granule positions always count 48 kHz samples
    preSkip = data.readUInt16LE(packet + 10);
  } else return null;
  // The last page of this stream holds the total sample count.
  for (let at = data.lastIndexOf('OggS', data.length - 27, 'latin1'); at >= 0; ) {
    if (at + 27 <= data.length && data.readUInt32LE(at + 14) === serial) {
      const granule = Number(data.readBigInt64LE(at + 6));
      if (granule > 0) return (granule - preSkip) / rate;
    }
    at = at > 0 ? data.lastIndexOf('OggS', at - 1, 'latin1') : -1;
  }
  return null;
}

// ---------------------------------------------------------------- MP4 / M4A

function mp4(data: Buffer): AudioProbe {
  const moov = childBox(data, 0, data.length, 'moov');
  if (!moov) return { problem: NO_LENGTH };
  if (!hasSoundTrack(data, moov.start, moov.end)) return { problem: 'has no sound in it' };
  const mvhd = childBox(data, moov.start, moov.end, 'mvhd');
  if (!mvhd) return { problem: NO_LENGTH };
  const version = data[mvhd.start];
  const timescale = data.readUInt32BE(mvhd.start + (version === 1 ? 20 : 12));
  const duration = version === 1 ? Number(data.readBigUInt64BE(mvhd.start + 24)) : data.readUInt32BE(mvhd.start + 16);
  return measured('m4a', timescale ? duration / timescale : null);
}

/** The payload [start, end) of the first `type` box among the boxes in [from, to). */
function childBox(data: Buffer, from: number, to: number, type: string): { start: number; end: number } | null {
  let at = from;
  while (at + 8 <= to) {
    let size = data.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      size = Number(data.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header) return null;
    if (data.toString('latin1', at + 4, at + 8) === type) return { start: at + header, end: Math.min(to, at + size) };
    at += size;
  }
  return null;
}

/** A trak whose media handler is 'soun' (an audio track) — a silent video is not a track. */
function hasSoundTrack(data: Buffer, from: number, to: number): boolean {
  for (let at = data.indexOf('hdlr', from, 'latin1'); at >= 0 && at < to; at = data.indexOf('hdlr', at + 4, 'latin1')) {
    if (data.toString('latin1', at + 12, at + 16) === 'soun') return true;
  }
  return false;
}

// ---------------------------------------------------------------- MP3 / AAC (ADTS)

function id3End(data: Buffer): number {
  const size = ((data[6] & 0x7f) << 21) | ((data[7] & 0x7f) << 14) | ((data[8] & 0x7f) << 7) | (data[9] & 0x7f);
  return 10 + size + (data[5] & 0x10 ? 10 : 0);
}

const MP3_BITRATES: Record<string, number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG-1
  2: [22050, 24000, 16000], // MPEG-2
  0: [11025, 12000, 8000], // MPEG-2.5
};
const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

interface MpegFrame {
  version: number;
  layer: number;
  bitrate: number;
  rate: number;
  samples: number;
  length: number;
  mono: boolean;
}

function mp3Frame(data: Buffer, at: number): MpegFrame | null {
  if (at + 4 > data.length || data[at] !== 0xff || (data[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (data[at + 1] >> 3) & 3;
  const layerBits = (data[at + 1] >> 1) & 3;
  const bitrateIndex = data[at + 2] >> 4;
  const rateIndex = (data[at + 2] >> 2) & 3;
  if (version === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const layer = 4 - layerBits;
  const bitrate = MP3_BITRATES[`${version === 3 ? 1 : 2}-${layer}`][bitrateIndex];
  const rate = MP3_RATES[version][rateIndex];
  const padding = (data[at + 2] >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 3 && version !== 3 ? 576 : 1152;
  const length =
    layer === 1
      ? (Math.floor((12 * bitrate * 1000) / rate) + padding) * 4
      : Math.floor(((samples / 8) * bitrate * 1000) / rate) + padding;
  return { version, layer, bitrate, rate, samples, length, mono: data[at + 3] >> 6 === 3 };
}

function adtsFrame(data: Buffer, at: number): { length: number; samples: number; rate: number } | null {
  if (at + 7 > data.length || data[at] !== 0xff || (data[at + 1] & 0xf6) !== 0xf0) return null;
  const rate = ADTS_RATES[(data[at + 2] >> 2) & 0x0f];
  const length = ((data[at + 3] & 0x03) << 11) | (data[at + 4] << 3) | (data[at + 5] >> 5);
  if (!rate || length < 7) return null;
  return { length, samples: ((data[at + 6] & 0x03) + 1) * 1024, rate };
}

/** The first real frame at or after `from`: two frames in a row, so random bytes are not taken for audio. */
function findMpegFrame(data: Buffer, from: number): { kind: 'mp3' | 'aac'; offset: number } | null {
  const limit = Math.min(data.length - 4, from + 256 * 1024);
  for (let at = from; at < limit; at++) {
    if (data[at] !== 0xff) continue;
    const adts = adtsFrame(data, at);
    if (adts && (at + adts.length >= data.length || adtsFrame(data, at + adts.length))) {
      return { kind: 'aac', offset: at };
    }
    const mp3 = mp3Frame(data, at);
    if (mp3 && (at + mp3.length >= data.length || mp3Frame(data, at + mp3.length))) {
      return { kind: 'mp3', offset: at };
    }
  }
  return null;
}

function mp3Seconds(data: Buffer, at: number): number | null {
  const frame = mp3Frame(data, at);
  if (!frame) return null;
  // VBR files say how many frames they have (Xing / Info after the side info, or VBRI at a fixed place).
  const sideInfo = frame.version === 3 ? (frame.mono ? 17 : 32) : frame.mono ? 9 : 17;
  const xing = at + 4 + sideInfo;
  const tag = data.toString('latin1', xing, xing + 4);
  if ((tag === 'Xing' || tag === 'Info') && data.readUInt32BE(xing + 4) & 1) {
    const frames = data.readUInt32BE(xing + 8);
    if (frames) return (frames * frame.samples) / frame.rate;
  }
  if (data.toString('latin1', at + 36, at + 40) === 'VBRI') {
    const frames = data.readUInt32BE(at + 36 + 14);
    if (frames) return (frames * frame.samples) / frame.rate;
  }
  // Constant bitrate: the audio bytes at that rate (an ID3v1 tag at the end is not audio).
  const end = data.length >= 128 && data.toString('latin1', data.length - 128, data.length - 125) === 'TAG' ? 128 : 0;
  return ((data.length - at - end) * 8) / (frame.bitrate * 1000);
}

function adtsSeconds(data: Buffer, at: number): number | null {
  let samples = 0;
  let rate = 0;
  while (at < data.length) {
    const frame = adtsFrame(data, at);
    if (!frame) break;
    samples += frame.samples;
    rate = frame.rate;
    at += frame.length;
  }
  return rate ? samples / rate : null;
}
