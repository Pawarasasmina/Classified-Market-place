import sharp from 'sharp';
import {
  assess,
  defaults,
  estimate,
  photoSignal,
  similarImage,
  similarity,
} from './listing-signals';
import { validatedRules } from './listing-review.service';

const ad = {
  id: 'one',
  sellerId: 'seller',
  title: 'Canon EOS 50',
  description:
    'Very good condition, only used twice with a weather sealed case',
  location: 'Dubai',
  categoryId: 'cameras',
  attributes: { model: 'EOS 50' },
  price: 1000,
  currency: 'AED',
  images: [{ url: '/photo', mediaAsset: null }],
};
const pool = Array.from({ length: 10 }, (_, i) => ({
  ...ad,
  id: String(i),
  sellerId: 'owner' + i,
  price: 900 + i * 20,
}));
describe('Local listing signals', () => {
  it('matches resized, recompressed and identical images without matching unrelated uniform images', async () => {
    const buffer = await sharp(
      Buffer.from(
        '<svg width="640" height="480"><rect width="640" height="480" fill="white"/><circle cx="300" cy="210" r="170" fill="black"/></svg>',
      ),
    )
      .png()
      .toBuffer();
    const a = await photoSignal(buffer);
    const b = await photoSignal(
      await sharp(buffer).resize(240).jpeg().toBuffer(),
    );
    expect(similarImage(a, a)).toBe(true);
    expect(similarImage(a, b)).toBe(true);
    expect(similarImage(a, { ...b, blank: true })).toBe(false);
    expect(b.small).toBe(true);
  });
  it('counts each signal once and skips self', () => {
    expect(assess(ad, [ad], defaults, null, 0, 0).score).toBe(0);
    const result = assess(ad, pool, defaults, null, 0, 0);
    expect(result.score).toBe(50);
    expect(result.flags.map((f) => f.key)).toEqual(['duplicate', 'photo']);
  });
  it('checks disguised keywords, suspicious requests, rate and history with a score cap', () => {
    expect(
      assess(
        { ...ad, description: 'Fake p.a.s.s.p.o.r.t send deposit now' },
        [],
        defaults,
        null,
        6,
        2,
      ).score,
    ).toBe(100);
    expect(
      assess(
        { ...ad, description: 'buy buy buy buy' },
        [],
        defaults,
        null,
        0,
        0,
      ).score,
    ).toBe(15);
  });
  it('accepts disabled signals and rejects invalid rules', () => {
    const rules = validatedRules({
      ...defaults,
      weights: { ...defaults.weights, photo: 0 },
    });
    expect(assess(ad, pool, rules, null, 0, 0).score).toBe(20);
    expect(() => validatedRules({ ...rules, urgent: 10 })).toThrow();
    expect(() => validatedRules({ ...rules, keywords: [' '] })).toThrow();
  });
  it('keeps only comparable prices and hides sparse or concentrated data', () => {
    const market = estimate(ad, [
      ...pool,
      { ...pool[0], price: 1e6 },
      { ...pool[1], currency: 'USD' },
    ]);
    expect(market).toMatchObject({ median: 990, count: 10, local: true });
    expect(estimate(ad, pool.slice(0, 7))).toBeNull();
    expect(
      estimate(
        ad,
        pool.map((a) => ({ ...a, sellerId: 'one' })),
      ),
    ).toBeNull();
    expect(assess({ ...ad, price: 10 }, [], defaults, market, 0, 0).score).toBe(
      25,
    );
    expect(similarity(ad, pool[0])).toBeGreaterThan(
      similarity(ad, { ...pool[0], title: 'Other', attributes: {} }),
    );
  });
});
