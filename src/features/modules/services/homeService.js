import "server-only";
import * as homeRepository from "@/features/modules/repositories/homeRepository";
import { profilePhotoService } from "@/features/user/services/profilePhotoService";

export const homeService = {
  // Side panel of the module picker — only about the signed-in user themself.
  async getOverview(actor) {
    const [roles, lastSignIn, photoFileName, gender] = await Promise.all([
      actor.activeCampusId == null ? [] : homeRepository.findRoleNames(actor.id, actor.activeCampusId),
      homeRepository.findPreviousSignIn(actor.id),
      profilePhotoService.getFileName(actor),
      homeRepository.findGender(actor.id),
    ]);

    return { roles, lastSignIn, photoFileName, gender };
  },
};
