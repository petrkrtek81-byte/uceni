export type Subject = "matematika" | "cestina";
export type SubjectFilter = Subject | "oboje";
export type AnswerType = "input" | "abcd" | "ano_ne";
export type ProgressStatus = "correct" | "partial" | "wrong" | "skipped";
export type AdaptiveBucket = "weak" | "new" | "review" | "retry" | "similar";

export interface Stroke {
  points: Array<{ x: number; y: number }>;
  color: string;
  size: number;
  isEraser: boolean;
}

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

export interface TopicStat {
  subject: Subject;
  topic_tag: string;
  correct_count: number;
  partial_count: number;
  wrong_count: number;
  mastery_score: number;
  last_practiced_at: string;
}

export interface AdaptiveItem {
  question: Question;
  bucket: AdaptiveBucket;
}
