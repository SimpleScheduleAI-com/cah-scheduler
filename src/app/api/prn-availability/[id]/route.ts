import { NextResponse } from "next/server";
import {
  nurseWithoutStaff,
  nurseWithoutStaffResponse,
} from "@/lib/auth/nurse-scope";
import {
  availabilityErrorResponse,
  availabilityRowFor,
  deleteAvailability,
  nurseCaller,
  saveAvailability,
} from "@/lib/staffing/prn-save";

// Nurses do not reach this route through the middleware (src/lib/auth/roles.ts
// allows them the collection only). Each handler still holds a nurse to her own
// row, so opening the route later cannot open other people's.

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const { id } = await params;
  try {
    return NextResponse.json(availabilityRowFor(id, nurseCaller(request)));
  } catch (err) {
    return availabilityErrorResponse(err);
  }
}

export async function PUT(request: Request, { params }: Context) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const callerStaffId = nurseCaller(request);
  try {
    const { staffId } = availabilityRowFor(id, callerStaffId);
    const { row } = saveAvailability({
      staffId,
      body,
      callerStaffId,
      rowId: id,
    });
    return NextResponse.json(row);
  } catch (err) {
    return availabilityErrorResponse(err);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const { id } = await params;
  try {
    deleteAvailability(id, nurseCaller(request));
    return NextResponse.json({ success: true });
  } catch (err) {
    return availabilityErrorResponse(err);
  }
}
