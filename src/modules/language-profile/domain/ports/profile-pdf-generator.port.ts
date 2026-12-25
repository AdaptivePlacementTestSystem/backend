export interface ProfilePdfSkillItem {
  skill: string;
  itemsAnswered: number;
  correctCount: number;
  accuracy: number;
  cefrEstimate?: string | null;
}

export interface ProfilePdfErrorPattern {
  topic: string;
  skill?: string;
  errorCount?: number;
  totalCount?: number;
  errorRate?: number;
}

export interface ProfilePdfHistoryRow {
  examRoundTitle: string;
  completedAt: Date | string | null;
  itemsAdministered: number;
  cefrLevel: string | null;
  theta: number | null;
  standardError: number | null;
  status: string;
}

export interface ProfilePdfData {
  generatedAt: Date;
  student: {
    studentCode: string;
    fullName: string;
    email: string;
  };
  latest: {
    completedAt: string;
    cefrLevel: string;
    cefrConfidence?: string | null;
    theta: number;
    standardError: number;
    confidenceInterval95: [number, number];
    itemsAdministered: number | null;
    stoppingReason: string | null;
    skillProfiles: ProfilePdfSkillItem[];
    errorPatterns: ProfilePdfErrorPattern[];
    recommendations: string[];
  } | null;
  history: ProfilePdfHistoryRow[];
}

export const PROFILE_PDF_GENERATOR = 'IProfilePdfGenerator';

export interface IProfilePdfGenerator {
  generate(data: ProfilePdfData): Promise<Buffer>;
}
