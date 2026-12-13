import { createClient } from "@supabase/supabase-js";

const FALLBACK_URL = "https://qpbxxbqhynobcogbkele.supabase.co";
const FALLBACK_ANON_KEY = "sb_publishable_mhcixGoyaD1n3R6kHahErg_R-FRyams";

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || FALLBACK_URL;
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || FALLBACK_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export interface TutorResponse {
  reply: string;
  model_used?: string;
}

export async function callGeminiTutor(payload: {
  action: "explain" | "check_canvas";
  subject: string;
  question_text: string;
  options?: string[] | null;
  correct_answer?: string;
  user_answer?: string;
  explanation?: string;
  image_base64?: string;
}): Promise<TutorResponse> {
  const { data, error } = await supabase.functions.invoke("gemini-tutor", {
    body: payload,
  });

  if (error) {
    throw new Error(error.message || "Nepodařilo se spojit s AI doučovatelem.");
  }
  if (data?.error) {
    throw new Error(data.error);
  }
  return data as TutorResponse;
}
