export interface SendMailOptions {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  replyTo?: string;
}

export interface AcademicAdviceMailParams {
  to: string;
  studentName: string;
  studentCode: string;
  subject: string;
  message: string;
  senderName: string;
  senderRoleLabel: string;
  senderEmail?: string;
  latestSummary?: {
    cefrLabel: string;
    theta: number;
    standardError: number;
  };
}

export interface IMailPort {
  sendMail(options: SendMailOptions): Promise<boolean>;
  sendPasswordResetOtp(email: string, otp: string): Promise<boolean>;
  sendTemporaryPassword(
    email: string,
    fullName: string,
    tempPassword: string,
    studentCode?: string,
  ): Promise<boolean>;
  sendAcademicAdvice(params: AcademicAdviceMailParams): Promise<boolean>;
}
