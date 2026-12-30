// Shaders that games are known to use, by serial number, so that the first visit doesn't have to find them.
// They come from takeNewShaders() and stay valid as long as SHADERCAPS in the core doesn't change.
export const KNOWN_SHADERS = {
  // Dragon Ball Z: Budokai Tenkaichi 2 (USA)
  'SLUS-21441': [
    1, 36, 257, 292, 293, 328,
    1024, 1025, 3072, 3073, 3108, 3145,
    3584, 3621, 3840, 3877, 11300, 13313,
    13348, 42753, 65536, 65537, 65864, 66561,
    66816, 66817, 66888, 68608, 68609, 69120,
    69376, 69377, 69412, 74753, 77568, 100097,
    100133, 108289, 1117696, 23622389248, 23622389504, 23623437824,
    23623438080, 32212268289, 32212333825, 32213372672, 34360332032, 34361380352,
    34361380608, 66573579556, 418759380480, 431645462272, 431645593344,
  ],
};
