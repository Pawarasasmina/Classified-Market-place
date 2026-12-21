import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CategoriesService } from './categories.service';

describe('Category forms and imports', () => {
  const field = {
    key: 'jobType',
    label: 'Job type',
    type: 'select',
    required: true,
    options: ['Contract', 'Full-time'],
  };
  const parent = {
    id: '1',
    name: 'Jobs',
    slug: 'jobs',
    parentId: null,
    schemaDefinition: { fields: [field] },
  };
  const child = {
    id: '2',
    name: 'Tech',
    slug: 'tech',
    parentId: '1',
    schemaDefinition: { fields: [{ ...field, key: 'role' }] },
  };
  const category = {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const service = new CategoriesService({
    category,
  } as unknown as PrismaService);
  beforeEach(() => {
    jest.resetAllMocks();
    category.findMany.mockResolvedValue([parent, child]);
    category.findUnique.mockImplementation(
      ({ where }: { where: { slug?: string; id?: string } }) =>
        [parent, child].find((c) => c.id === where.id || c.slug === where.slug),
    );
    category.update.mockResolvedValue(child);
  });

  it.each(
    [
      [field, field],
      [{ ...field, key: ' ' }],
      [{ ...field, type: 'date' }],
      [{ ...field, required: 'false' }],
      [{ ...field, options: [] }],
      [{ ...field, options: ['Full-time', 'Full-time'] }],
      [{ ...field, options: [' '] }],
    ].map((fields) => ({ fields })),
  )(
    'rejects invalid schemas before single and bulk writes %j',
    async (schemaDefinition) => {
      const row = { name: 'Tech', schemaDefinition };
      await expect(service.create(row)).rejects.toThrow(BadRequestException);
      await expect(service.update('tech', row)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.bulkUpsert({ rows: [{ name: 'Other' }, row] }),
      ).rejects.toThrow('Row 3');
      expect(category.create).not.toHaveBeenCalled();
      expect(category.update).not.toHaveBeenCalled();
    },
  );

  it('rejects moving a parent under its own descendants', async () => {
    await expect(
      service.update('jobs', { parentSlug: 'tech' }),
    ).rejects.toThrow('ancestor');
    const result = await service.bulkUpsert({
      rows: [{ name: 'Jobs', parentSlug: 'tech' }],
      updateExisting: true,
    });
    expect(result.failed).toBe(1);
    expect(category.update).not.toHaveBeenCalled();
  });

  it('preserves child fields and parent links during metadata edits', async () => {
    await service.update('tech', { name: 'Tech', parentSlug: 'jobs' });
    await service.bulkUpsert({
      rows: [{ name: 'Tech', listingExpiryDays: 35 }],
      updateExisting: true,
    });
    const calls = category.update.mock.calls as [
      { data: { parentId: string; schemaDefinition?: unknown } },
    ][];
    expect(calls).toHaveLength(2);
    for (const [{ data }] of calls) {
      expect(data.parentId).toBe(parent.id);
      expect(data.schemaDefinition).toBeUndefined();
    }
  });

  it('imports children first in the sheet and copies the resolved parent schema', async () => {
    category.findMany.mockResolvedValue([]);
    category.create.mockResolvedValueOnce(parent).mockResolvedValueOnce(child);
    const result = await service.bulkUpsert({
      rows: [
        { name: 'Tech', parentSlug: 'jobs', useParentQuestions: true },
        { name: 'Jobs', schemaDefinition: parent.schemaDefinition },
      ],
    });
    expect(result).toMatchObject({ created: 2, failed: 0 });
    const calls = category.create.mock.calls as [unknown][];
    expect(calls[1][0]).toMatchObject({
      data: { parentId: '1', schemaDefinition: parent.schemaDefinition },
    });
  });
});
