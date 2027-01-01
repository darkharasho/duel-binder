import { FriendAvatar } from '@/features/friends/FriendAvatar'
import type { Me } from '@shared/cloud'

/** The account's picture, or its initial, which opens Settings. */
export function AccountButton({
  user,
  onOpen
}: {
  user: Me
  onOpen: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label="Account and settings"
      onClick={onOpen}
      // The room around the picture is for fingers, and takes none from the page.
      className="-m-1.5 flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
    >
      <FriendAvatar user={user} />
    </button>
  )
}
