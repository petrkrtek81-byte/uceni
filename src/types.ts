export type Subject = "matematika" | "cestina";
export type AnswerType = "input" | "abcd" | "ano_ne";
export type ProgressStatus = "correct" | "wrong" | "skipped";

export interface Mission {
  id: string;
  slug: string;
  subject: Subject;
  title: string;
  description: string | null;
  mission_type: "topic" | "exam";
  order_index: number;
}

export interface Question {
  id: string;
  mission_id: string | null;
  subject: Subject;
  topic_tag: string;
  source_year: string;
  question_number: number | null;
  question_text: string;
  diagram_svg: string | null;
  image_url: string | null;
  answer_type: AnswerType;
  options: string[] | null;
  correct_answer: string;
  accepted_variants: string[];
  explanation: string;
}

export interface ProgressEntry {
  question_id: string;
  status: ProgressStatus;
  user_answer: string | null;
  updated_at: string;
}
