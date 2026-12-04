import { z } from "zod";

const CONTROL = /[\u0000-\u001F\u007F]/;

export function isValidPhone(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 40) return false;
  if (!/^[0-9+().\-\s]+$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

export const visitorDetailsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Please enter your full name.")
    .max(120, "Name is too long.")
    .refine((value) => !CONTROL.test(value), "Please enter your full name."),
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(200, "Email is too long."),
  phone: z
    .string()
    .trim()
    .min(1, "Please enter your phone number.")
    .max(40, "Phone number is too long.")
    .refine(isValidPhone, "Please enter a valid phone number."),
  companyName: z
    .string()
    .trim()
    .max(160, "Organisation name is too long.")
    .refine(
      (value) => value.length === 0 || value.length >= 2,
      "Please enter the organisation name, or leave it blank.",
    )
    .refine((value) => !CONTROL.test(value), "Please enter the organisation name, or leave it blank."),
  companyWebsite: z.string().max(200).optional().or(z.literal("")),
});

export const chatMessageSchema = z.object({
  conversationId: z.string().uuid("This conversation could not be found."),
  token: z.string().trim().min(20).max(200),
  message: z
    .string()
    .trim()
    .min(1, "Please enter a message.")
    .max(2000, "Message is too long.")
    .refine((value) => !CONTROL.test(value), "Please enter a message."),
  clientMessageId: z.string().uuid(),
});

export type VisitorDetails = z.infer<typeof visitorDetailsSchema>;
export type ChatMessageInput = z.infer<typeof chatMessageSchema>;

export function formatVisitorErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string" && !fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}
