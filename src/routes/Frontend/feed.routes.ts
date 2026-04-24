import { Router } from "express";
import multer from "multer";
import { authenticate } from "../../middleware/auth.middleware";
import {
  addOrUpdateComment,
  createAndUpdateFeed,
  deleteFeed,
  farmerProfile,
  feedCategory,
  fetchVimeoUploadedVideos,
  followersList,
  followToggle,
  followingList,
  toggleBookmark,
  toggleLike,
} from "../../controllers/App/feed.controller";

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.use(authenticate);

router.post("/create-update", upload.any(), createAndUpdateFeed);
router.post("/comment/add", addOrUpdateComment);
router.post("/like/toggle", toggleLike);
router.post("/bookmark/toggle", toggleBookmark);
router.post("/follow/toggle", followToggle);
router.post("/farmer/profile", farmerProfile);
router.get("/follow/followers", followersList);
router.get("/follow/following", followingList);
router.delete("/delete/:id", deleteFeed);
router.get("/category-and-products", feedCategory);
router.get("/list", fetchVimeoUploadedVideos);

export default router;

