import React from 'react';
import { H2 } from '../ui.jsx';
import Candidates from './Candidates.jsx';

// The caregiver's review queue: what Memora learned from the patient's words, waiting for a person to check it.
// This is the human in the loop. Confirmed things become memories Memora can use; rejected ones are forgotten and not suggested again.
export default function Review({ pid, me }) {
  return (
    <div className="space-y-4">
      <H2 hint="Memora listens and writes down what it learns, but it never trusts it on its own. You check each one: confirm it, fix the wording, or reject it.">Review what Memora learned</H2>
      <Candidates pid={pid} showEmpty canAddPeople={me?.user?.role === 'admin'} />
    </div>
  );
}
