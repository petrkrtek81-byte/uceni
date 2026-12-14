export type Subject = "matematika" | "cestina";
export type SubjectFilter = Subject | "oboje";
export type AnswerType = "input" | "abcd" | "ano_ne";
export type ProgressStatus = "correct" | "partial" | "wrong" | "skipped";
export type AdaptiveBucket = "weak" | "new" | "review" | "retry" | "similar";
export type SessionMode = "adaptive" | "mission" | "mistakes";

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
  canvas_image_url?: string | null;
  ai_feedback?: string | null;
  created_at?: string;
  updated_at: string;
}

export interface UserAttempt {
  id: string;
  question_id: string;
  session_id: string | null;
  user_answer: string | null;
  status: "correct" | "partial" | "wrong";
  canvas_image_url: string | null;
  ai_feedback: string | null;
  created_at: string;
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

export interface SessionQueueRef {
  id: string;
  bucket: AdaptiveBucket;
}

export interface StudySession {
  id: string;
  mode: SessionMode;
  mission_id: string | null;
  subject: SubjectFilter;
  title: string;
  question_ids: SessionQueueRef[];
  results: Record<number, "correct" | "partial" | "wrong">;
  draft_canvases: Record<string, Stroke[]>;
  current_index: number;
  status: "in_progress" | "completed";
  score: number;
  started_at: string;
  updated_at: string;
}
