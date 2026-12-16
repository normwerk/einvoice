package dev.normwerk.phive;

import java.io.File;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;

import com.helger.diagnostics.error.IError;
import com.helger.diagnostics.error.level.EErrorLevel;
import com.helger.diver.api.coord.DVRCoordinate;
import com.helger.io.resource.FileSystemResource;
import com.helger.json.JsonArray;
import com.helger.json.JsonObject;
import com.helger.json.serialize.IJsonWriterSettings;
import com.helger.json.serialize.JsonWriterSettings;
import com.helger.phive.api.execute.ValidationExecutionManager;
import com.helger.phive.api.executorset.IValidationExecutorSet;
import com.helger.phive.api.executorset.ValidationExecutorSetRegistry;
import com.helger.phive.api.result.ValidationResult;
import com.helger.phive.api.result.ValidationResultList;
import com.helger.phive.peppol.PeppolValidation2026_05;
import com.helger.phive.xml.source.IValidationSourceXML;
import com.helger.phive.xml.source.ValidationSourceXML;
import com.helger.ubl21.UBL21Marshaller;
import oasis.names.specification.ubl.schema.xsd.commonaggregatecomponents_21.CreditNoteLineType;
import oasis.names.specification.ubl.schema.xsd.commonaggregatecomponents_21.InvoiceLineType;
import oasis.names.specification.ubl.schema.xsd.commonaggregatecomponents_21.MonetaryTotalType;
import oasis.names.specification.ubl.schema.xsd.commonaggregatecomponents_21.TaxCategoryType;
import oasis.names.specification.ubl.schema.xsd.commonaggregatecomponents_21.TaxSubtotalType;
import oasis.names.specification.ubl.schema.xsd.commonaggregatecomponents_21.TaxTotalType;
import oasis.names.specification.ubl.schema.xsd.creditnote_21.CreditNoteType;
import oasis.names.specification.ubl.schema.xsd.invoice_21.InvoiceType;
import org.w3c.dom.Document;

public final class PhiveCli {
  private static final IJsonWriterSettings PRETTY_JSON =
      JsonWriterSettings.DEFAULT_SETTINGS_FORMATTED;

  public static void main(final String[] args) throws Exception {
    if (args.length == 0) {
      System.err.println("Usage: phive-cli [--vesid <id|auto>] <file1.xml> [file2.xml ...]");
      System.err.println("       phive-cli --extract <file1.xml> [file2.xml ...]");
      System.exit(2);
    }

    if ("--extract".equals(args[0])) {
      final List<String> files = new ArrayList<>();
      for (int i = 1; i < args.length; i++) {
        files.add(args[i]);
      }
      if (files.isEmpty()) {
        System.err.println("--extract requires at least one file");
        System.exit(2);
      }
      System.exit(runExtract(files));
      return;
    }

    String vesidArg = "auto";
    final List<String> files = new ArrayList<>();
    for (int i = 0; i < args.length; i++) {
      if ("--vesid".equals(args[i])) {
        if (i + 1 >= args.length) {
          System.err.println("--vesid requires an argument");
          System.exit(2);
        }
        vesidArg = args[++i];
      } else {
        files.add(args[i]);
      }
    }
    if (files.isEmpty()) {
      System.err.println("No input files specified");
      System.exit(2);
    }

    System.exit(runValidate(vesidArg, files));
  }

  private static String detectRootLocalName(final File file) throws Exception {
    final DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
    factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
    factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
    factory.setNamespaceAware(true);
    final Document doc = factory.newDocumentBuilder().parse(file);
    return doc.getDocumentElement().getLocalName();
  }

  private static DVRCoordinate resolveVesid(final String vesidArg, final File file)
      throws Exception {
    if (!"auto".equals(vesidArg)) {
      return DVRCoordinate.parseOrThrow(vesidArg);
    }
    final String root = detectRootLocalName(file);
    if ("Invoice".equals(root)) {
      return PeppolValidation2026_05.VID_OPENPEPPOL_INVOICE_UBL_V3;
    }
    if ("CreditNote".equals(root)) {
      return PeppolValidation2026_05.VID_OPENPEPPOL_CREDIT_NOTE_UBL_V3;
    }
    throw new IllegalArgumentException(
        "Cannot auto-detect VESID for root element <" + root + "> in " + file.getPath());
  }

  private static JsonObject errorToJson(final IError err) {
    final JsonObject obj = new JsonObject();
    if (err.getErrorID() != null) {
      obj.add("id", err.getErrorID());
    }
    obj.add("level", err.getErrorLevel().getID());
    if (err.hasErrorLocation()) {
      obj.add("location", err.getErrorLocation().getAsString());
    }
    obj.add("text", err.getErrorText(Locale.ROOT));
    return obj;
  }

  private static int runValidate(final String vesidArg, final List<String> files) throws Exception {
    final ValidationExecutorSetRegistry<IValidationSourceXML> registry =
        new ValidationExecutorSetRegistry<>();
    PeppolValidation2026_05.initBilling(registry);

    final JsonArray resultsArray = new JsonArray();
    boolean allValid = true;

    for (final String filePath : files) {
      final File file = new File(filePath);
      if (!file.isFile()) {
        System.err.println("File not found: " + filePath);
        return 2;
      }

      final DVRCoordinate coord = resolveVesid(vesidArg, file);
      final IValidationExecutorSet<IValidationSourceXML> ves = registry.getOfID(coord);
      if (ves == null) {
        System.err.println("Unknown VESID: " + coord.getAsSingleID());
        return 2;
      }

      final ValidationResultList vrl =
          ValidationExecutionManager.executeValidation(
              ves, ValidationSourceXML.create(new FileSystemResource(file)));

      final JsonArray errors = new JsonArray();
      final JsonArray warnings = new JsonArray();
      for (final ValidationResult vr : vrl) {
        for (final IError err : vr.getErrorList()) {
          if (err.isError()) {
            errors.add(errorToJson(err));
          } else if (err.getErrorLevel().isGE(EErrorLevel.WARN)) {
            warnings.add(errorToJson(err));
          }
        }
      }

      final boolean valid = vrl.containsNoError() && errors.isEmpty();
      if (!valid) {
        allValid = false;
      }

      final JsonObject entry = new JsonObject();
      entry.add("file", filePath);
      entry.add("vesid", coord.getAsSingleID());
      entry.add("valid", valid);
      entry.add("errors", errors);
      entry.add("warnings", warnings);
      resultsArray.add(entry);
    }

    final JsonObject root = new JsonObject();
    root.add("results", resultsArray);
    System.out.println(root.getAsJsonString(PRETTY_JSON));
    return allValid ? 0 : 1;
  }

  private static String bd(final BigDecimal value) {
    return value == null ? null : value.toPlainString();
  }

  private static void addIfNotNull(
      final JsonObject obj, final String key, final BigDecimal value) {
    if (value != null) {
      obj.add(key, value.toPlainString());
    }
  }

  private static JsonObject totalsToJson(final MonetaryTotalType t) {
    final JsonObject obj = new JsonObject();
    if (t == null) {
      return obj;
    }
    addIfNotNull(obj, "lineExtensionAmount", t.getLineExtensionAmountValue());
    addIfNotNull(obj, "taxExclusiveAmount", t.getTaxExclusiveAmountValue());
    addIfNotNull(obj, "taxInclusiveAmount", t.getTaxInclusiveAmountValue());
    addIfNotNull(obj, "allowanceTotalAmount", t.getAllowanceTotalAmountValue());
    addIfNotNull(obj, "chargeTotalAmount", t.getChargeTotalAmountValue());
    addIfNotNull(obj, "prepaidAmount", t.getPrepaidAmountValue());
    addIfNotNull(obj, "payableRoundingAmount", t.getPayableRoundingAmountValue());
    addIfNotNull(obj, "payableAmount", t.getPayableAmountValue());
    return obj;
  }

  private static JsonObject taxTotalToJson(final List<TaxTotalType> taxTotals) {
    final JsonObject obj = new JsonObject();
    if (taxTotals == null || taxTotals.isEmpty()) {
      return obj;
    }
    final TaxTotalType first = taxTotals.get(0);
    addIfNotNull(obj, "taxAmount", first.getTaxAmountValue());
    final JsonArray subtotals = new JsonArray();
    for (final TaxSubtotalType sub : first.getTaxSubtotal()) {
      final JsonObject s = new JsonObject();
      final TaxCategoryType cat = sub.getTaxCategory();
      if (cat != null) {
        if (cat.getIDValue() != null) {
          s.add("categoryCode", cat.getIDValue());
        }
        addIfNotNull(s, "percent", cat.getPercentValue());
      }
      addIfNotNull(s, "taxableAmount", sub.getTaxableAmountValue());
      addIfNotNull(s, "taxAmount", sub.getTaxAmountValue());
      subtotals.add(s);
    }
    obj.add("subtotals", subtotals);
    return obj;
  }

  private static int runExtract(final List<String> files) throws Exception {
    final JsonArray resultsArray = new JsonArray();
    for (final String filePath : files) {
      final File file = new File(filePath);
      if (!file.isFile()) {
        System.err.println("File not found: " + filePath);
        return 2;
      }
      final String rootName = detectRootLocalName(file);
      final JsonObject entry = new JsonObject();
      entry.add("file", filePath);
      entry.add("documentType", rootName);

      if ("Invoice".equals(rootName)) {
        final InvoiceType inv = UBL21Marshaller.invoice().read(file);
        if (inv == null) {
          System.err.println("Failed to parse UBL Invoice: " + filePath);
          return 2;
        }
        entry.add("id", inv.getIDValue());
        if (inv.getIssueDateValueLocal() != null) {
          entry.add("issueDate", inv.getIssueDateValueLocal().toString());
        }
        entry.add("typeCode", inv.getInvoiceTypeCodeValue());
        entry.add("currencyCode", inv.getDocumentCurrencyCodeValue());
        entry.add("totals", totalsToJson(inv.getLegalMonetaryTotal()));
        entry.add("taxTotal", taxTotalToJson(inv.getTaxTotal()));
        final JsonArray lines = new JsonArray();
        for (final InvoiceLineType line : inv.getInvoiceLine()) {
          final JsonObject l = new JsonObject();
          l.add("id", line.getIDValue());
          if (line.getInvoicedQuantity() != null) {
            l.add("quantity", bd(line.getInvoicedQuantityValue()));
            if (line.getInvoicedQuantity().getUnitCode() != null) {
              l.add("unitCode", line.getInvoicedQuantity().getUnitCode());
            }
          }
          addIfNotNull(l, "lineExtensionAmount", line.getLineExtensionAmountValue());
          lines.add(l);
        }
        entry.add("lines", lines);
      } else if ("CreditNote".equals(rootName)) {
        final CreditNoteType cn = UBL21Marshaller.creditNote().read(file);
        if (cn == null) {
          System.err.println("Failed to parse UBL CreditNote: " + filePath);
          return 2;
        }
        entry.add("id", cn.getIDValue());
        if (cn.getIssueDateValueLocal() != null) {
          entry.add("issueDate", cn.getIssueDateValueLocal().toString());
        }
        entry.add("typeCode", cn.getCreditNoteTypeCodeValue());
        entry.add("currencyCode", cn.getDocumentCurrencyCodeValue());
        entry.add("totals", totalsToJson(cn.getLegalMonetaryTotal()));
        entry.add("taxTotal", taxTotalToJson(cn.getTaxTotal()));
        final JsonArray lines = new JsonArray();
        for (final CreditNoteLineType line : cn.getCreditNoteLine()) {
          final JsonObject l = new JsonObject();
          l.add("id", line.getIDValue());
          if (line.getCreditedQuantity() != null) {
            l.add("quantity", bd(line.getCreditedQuantityValue()));
            if (line.getCreditedQuantity().getUnitCode() != null) {
              l.add("unitCode", line.getCreditedQuantity().getUnitCode());
            }
          }
          addIfNotNull(l, "lineExtensionAmount", line.getLineExtensionAmountValue());
          lines.add(l);
        }
        entry.add("lines", lines);
      } else {
        System.err.println("Unsupported root element <" + rootName + "> in " + filePath);
        return 2;
      }
      resultsArray.add(entry);
    }

    final JsonObject root = new JsonObject();
    root.add("results", resultsArray);
    System.out.println(root.getAsJsonString(PRETTY_JSON));
    return 0;
  }
}
