import { getAppConfig } from "@ekasaar/config";
import { CONVERSION_REGISTRY, TOOL_CATEGORIES, TOOL_REGISTRY } from "@ekasaar/shared";
import { prisma } from "@ekasaar/database";

export async function seedDatabase(): Promise<void> {
  const cfg = getAppConfig();

  // 1. Seed Tool Categories
  const categoryMap = new Map<string, string>();
  for (const cat of TOOL_CATEGORIES) {
    const saved = await prisma.toolCategory.upsert({
      where: { slug: cat.slug },
      update: {
        name: cat.name,
        description: cat.description,
        icon: cat.icon,
        sortOrder: cat.sortOrder,
      },
      create: {
        slug: cat.slug,
        name: cat.name,
        description: cat.description,
        icon: cat.icon,
        sortOrder: cat.sortOrder,
        isEnabled: true,
      },
    });
    categoryMap.set(cat.slug, saved.id);
  }

  // 2. Seed Tools
  for (const tool of TOOL_REGISTRY) {
    const categoryId = categoryMap.get(tool.categorySlug);
    if (!categoryId) continue;

    await prisma.tool.upsert({
      where: { slug: tool.slug },
      update: {
        name: tool.name,
        description: tool.description,
        categoryId,
        icon: tool.icon,
        inputFormats: tool.inputFormats,
        outputFormats: tool.outputFormats,
        processingEngine: tool.processingEngine,
        workerQueue: tool.workerQueue,
        isFeatured: tool.isFeatured,
        sortOrder: tool.sortOrder,
        configSchemaJson: tool.optionsSchema as unknown as object,
      },
      create: {
        slug: tool.slug,
        name: tool.name,
        description: tool.description,
        categoryId,
        icon: tool.icon,
        inputFormats: tool.inputFormats,
        outputFormats: tool.outputFormats,
        processingEngine: tool.processingEngine,
        workerQueue: tool.workerQueue,
        accessLevel: tool.accessLevel,
        guestEnabled: tool.guestEnabled,
        isEnabled: true,
        isFeatured: tool.isFeatured,
        maxFileSizeBytes: BigInt(tool.maxFileSizeBytes),
        maxFilesCount: tool.maxFilesCount,
        sortOrder: tool.sortOrder,
        configSchemaJson: tool.optionsSchema as unknown as object,
      },
    });
  }

  // 3. Seed Universal Conversion Registry
  for (const pair of CONVERSION_REGISTRY) {
    await prisma.conversion.upsert({
      where: { pairKey: pair.pairKey },
      update: {
        sourceFormat: pair.sourceFormat,
        targetFormat: pair.targetFormat,
        category: pair.category,
        processingEngine: pair.processingEngine,
        workerQueue: pair.workerQueue,
        isLossy: pair.isLossy,
        requiresOcr: pair.requiresOcr,
        maxFileSizeBytes: BigInt(pair.maxFileSizeBytes),
        supportedFeatures: pair.supportedFeatures,
        limitations: pair.limitations,
      },
      create: {
        pairKey: pair.pairKey,
        sourceFormat: pair.sourceFormat,
        targetFormat: pair.targetFormat,
        category: pair.category,
        processingEngine: pair.processingEngine,
        workerQueue: pair.workerQueue,
        isLossy: pair.isLossy,
        requiresOcr: pair.requiresOcr,
        maxFileSizeBytes: BigInt(pair.maxFileSizeBytes),
        supportedFeatures: pair.supportedFeatures,
        limitations: pair.limitations,
        isEnabled: true,
      },
    });
  }

  // 4. Seed Default System Settings (only create if absent so admin customizations persist)
  const defaultSettings = [
    {
      key: "guest.policy",
      category: "guest",
      description: "Configurable guest mode access, retention, and quota limits.",
      valueJson: {
        enabled: true,
        maxFileSizeBytes: cfg.guest.maxFileSizeBytes,
        maxFilesPerJob: cfg.guest.maxFilesPerJob,
        maxConcurrentJobs: cfg.guest.maxConcurrentJobs,
        dailyJobQuota: cfg.guest.dailyJobQuota,
        sessionTtlSeconds: cfg.guest.sessionTtlSeconds,
        fileRetentionSeconds: cfg.guest.fileRetentionSeconds,
        maxPdfPages: cfg.guest.maxPdfPages,
        maxImageDimension: cfg.guest.maxImageDimension,
        maxTempStorageBytes: cfg.guest.maxTempStorageBytes,
      },
    },
    {
      key: "system.rateLimits",
      category: "security",
      description: "API rate limit configuration per IP and per session.",
      valueJson: {
        guestRequestsPerMinute: 90,
        authenticatedRequestsPerMinute: 240,
        uploadRequestsPerMinute: 30,
      },
    },
    {
      key: "system.engines",
      category: "processing",
      description: "Active processing engine preferences.",
      valueJson: {
        aiProvider: cfg.ai.provider,
        aiModelName: cfg.ai.modelName,
        ocrEnabled: cfg.ocr.enabled,
        ocrLanguages: cfg.ocr.languages,
        storageProvider: cfg.storage.provider,
      },
    },
  ];

  for (const setting of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: setting,
    });
  }
}

if (import.meta.main) {
  seedDatabase()
    .then(async () => {
      console.log(
        `Seeded ${TOOL_CATEGORIES.length} categories, ${TOOL_REGISTRY.length} tools, and ${CONVERSION_REGISTRY.length} conversion pairs.`,
      );
      await prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error("Failed to seed database:", err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
