import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function DocCategoryInfoDialog() {
  return (
    <MasterInfoDialog
      title="Document categories"
      whatIsIt="The filing tree for documents, three levels deep: a master category, its sub categories, and for a few sub categories a nested category."
      whatItsFor="When a document is uploaded it is filed under a sub category (or a nested one where they exist). Every trust and company uses the same tree; the code in front of a master category is the owner's code plus the category number, so Land & Property reads QMT-03 for Quilon Medical Trust and RMT-03 for Royal Medical Trust. A category is deactivated, not deleted, so documents filed under it keep their history."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"QMT-03  Land & Property\n          Land documents\n            Land name / property address\n          Title deeds"}
        </pre>
      }
    />
  );
}
