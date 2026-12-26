// v0.9.0 - one diary's todos (tasks, goals and day reminders), kept current.
import { useEffect, useState } from 'react';
import type { Todo } from '../types';
import { onTodosChanged, todoService } from '../services/todoService';

export function useDiaryTodos(diaryId: string | null): Todo[] {
  const [todos, setTodos] = useState<Todo[]>([]);
  useEffect(() => {
    if (!diaryId) { setTodos([]); return; }
    let live = true;
    const load = () => {
      todoService.list(diaryId)
        .then(list => { if (live) setTodos(list); })
        .catch(err => console.error('[anamnesis/reminders] could not load', err));
    };
    load();
    const off = onTodosChanged(load);
    return () => { live = false; off(); };
  }, [diaryId]);
  return todos;
}
