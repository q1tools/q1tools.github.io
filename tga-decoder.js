// Decodes 24/32-bit true-color TGAs, uncompressed (type 2) or RLE (type 10), to top-down RGBA.
// Shared by the TGA and LMP converters.
function decodeTga(tgaArrayBuffer) {
    const src = new Uint8Array(tgaArrayBuffer);
    const type = src[2];
    const bits = src[16];
    if (src.length < 18 || (type !== 2 && type !== 10) || (bits !== 24 && bits !== 32)) {
        throw new Error('Only 24/32-bit true-color TGA files are supported.');
    }

    const width = src[12] | (src[13] << 8);
    const height = src[14] | (src[15] << 8);
    if (!width || !height) {
        throw new Error('The TGA file has no image size.');
    }
    const bytesPerPixel = bits / 8;
    const rightToLeft = (src[17] & 0x10) !== 0;
    const topToBottom = (src[17] & 0x20) !== 0;
    const colorMapBytes = src[1] ? (src[5] | (src[6] << 8)) * Math.ceil(src[7] / 8) : 0;
    let pos = 18 + src[0] + colorMapBytes; // Skip the header, image ID and any color map

    const rgba = new Uint8ClampedArray(width * height * 4);
    const total = width * height;
    let pixel = 0;

    function writePixel(from) {
        const column = pixel % width;
        const row = (pixel - column) / width;
        const x = rightToLeft ? width - 1 - column : column;
        const y = topToBottom ? row : height - 1 - row;
        const to = (y * width + x) * 4;
        rgba[to] = src[from + 2];
        rgba[to + 1] = src[from + 1];
        rgba[to + 2] = src[from];
        rgba[to + 3] = bytesPerPixel === 4 ? src[from + 3] : 255;
        pixel++;
    }

    while (pixel < total) {
        let count = total;
        let repeat = false;
        if (type === 10) {
            const packet = src[pos++];
            count = Math.min((packet & 0x7f) + 1, total - pixel);
            repeat = (packet & 0x80) !== 0;
        }
        const length = (repeat ? 1 : count) * bytesPerPixel;
        if (!(pos + length <= src.length)) {
            throw new Error('The TGA file is truncated.');
        }
        for (let i = 0; i < count; i++) {
            writePixel(repeat ? pos : pos + i * bytesPerPixel);
        }
        pos += length;
    }

    return { width, height, rgba };
}
