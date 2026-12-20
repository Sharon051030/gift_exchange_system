import type { Participant } from "./event-types";

export function participantPhotoUrl(participant: Participant) {
  if (participant.photoUrl !== undefined) return participant.photoUrl;
  if (participant.hasPhoto)
    return `/api/participants/${encodeURIComponent(participant.id)}/photo`;
  if (
    /^p-\d{2}$/.test(participant.id) &&
    participant.avatarTone >= 0 &&
    participant.avatarTone <= 5
  ) {
    return `/assets/draw/portrait-${participant.avatarTone + 1}.webp`;
  }
  return null;
}
