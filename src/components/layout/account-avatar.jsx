import {Avatar, AvatarFallback, AvatarImage} from "@/components/ui/avatar";
import {MaleUserIcon} from "@/components/icons/male-user-icon";
import {FemaleUserIcon} from "@/components/icons/female-user-icon";
import {initials} from "@/lib/utils";

// The signed-in user's small avatar: their picture, else a male / female portrait when an administrator
// recorded a gender, else their initials.
export function AccountAvatar({user, className}) {
  const Portrait = user.gender === "MALE" ? MaleUserIcon : user.gender === "FEMALE" ? FemaleUserIcon : null;
  return (
    <Avatar className={className}>
      {user.photoUrl && <AvatarImage src={user.photoUrl} alt="" />}
      <AvatarFallback className="rounded-full bg-primary/15 text-xs font-semibold text-primary">
        {Portrait ? <Portrait className="size-[75%]" /> : initials(user.displayName)}
      </AvatarFallback>
    </Avatar>
  );
}
