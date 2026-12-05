import { BarChart3, BookOpen, Cards, CalendarDays, FileText, MessageCircle, Settings, UsersRound, GraduationCap, CheckSquare } from "../icons";

export const moreItems = [
  { to: "/app/subjects", label: "Subjects", icon: BookOpen },
  { to: "/app/notes", label: "Notes", icon: FileText },
  { to: "/app/flashcards", label: "Flashcards", icon: Cards },
  { to: "/app/exam", label: "Exam Lab", icon: CheckSquare },
  { to: "/app/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/app/progress", label: "Progress", icon: BarChart3 },
  { to: "/app/study-rooms", label: "Study Rooms", icon: GraduationCap, CheckSquare },
  { to: "/app/groups", label: "Study Groups", icon: UsersRound },
  { to: "/app/chats", label: "Chats", icon: MessageCircle },
  { to: "/app/settings", label: "Settings", icon: Settings },
];
