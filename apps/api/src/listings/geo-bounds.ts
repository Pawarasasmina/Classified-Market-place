import { BadRequestException } from '@nestjs/common';

export function geoBounds(value?: string) {
  if (value == null) return;
  const parts = value.split(',');
  const [south, west, north, east] = parts.map(Number);
  if (
    parts.length !== 4 ||
    parts.some((part) => !part.trim() || !Number.isFinite(Number(part))) ||
    south < -90 ||
    north > 90 ||
    west < -180 ||
    east > 180 ||
    south >= north ||
    west >= east
  )
    throw new BadRequestException('Expected bounds as south,west,north,east');
  return { south, west, north, east };
}
