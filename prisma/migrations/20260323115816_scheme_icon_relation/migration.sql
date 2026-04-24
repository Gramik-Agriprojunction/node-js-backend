-- AddForeignKey
ALTER TABLE "schemes" ADD CONSTRAINT "schemes_icon_fkey" FOREIGN KEY ("icon") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE;
