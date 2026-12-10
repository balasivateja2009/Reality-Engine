#pragma once
#include "CoreMinimal.h"
#include "REWorldTypes.generated.h"

UENUM(BlueprintType)
enum class EREEpistemicStatus : uint8 { Measured, Inferred, Assumed, Simulated, Unknown };

USTRUCT(BlueprintType)
struct REALITYENGINE_API FREQuantity
{
    GENERATED_BODY()
    UPROPERTY(EditAnywhere, BlueprintReadWrite) double Value = 0.0;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) bool bHasValue = false;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FString Unit = TEXT("unknown");
    UPROPERTY(EditAnywhere, BlueprintReadWrite) double Uncertainty = 0.0;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) bool bHasUncertainty = false;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) EREEpistemicStatus Epistemic = EREEpistemicStatus::Unknown;
};

USTRUCT(BlueprintType)
struct REALITYENGINE_API FREEntityDescriptor
{
    GENERATED_BODY()
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FString Id;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FString Name;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FString Kind = TEXT("rigidBody");
    UPROPERTY(EditAnywhere, BlueprintReadWrite) bool bIsStatic = false;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FString GeometryType = TEXT("sphere");
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FVector LocationCm = FVector::ZeroVector;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FQuat Orientation = FQuat::Identity;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FVector VelocityCmS = FVector::ZeroVector;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FVector Scale = FVector(1.0f, 1.0f, 1.0f);
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FVector BoxSizeCm = FVector(30.0);
    UPROPERTY(EditAnywhere, BlueprintReadWrite) float RadiusCm = 15.0f;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) float HeightCm = 30.0f;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FREQuantity MassKg;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FLinearColor Color = FLinearColor(0.22f, 0.74f, 0.97f, 1.0f);
    UPROPERTY(EditAnywhere, BlueprintReadWrite) EREEpistemicStatus Epistemic = EREEpistemicStatus::Assumed;
    UPROPERTY(EditAnywhere, BlueprintReadWrite) TArray<FVector> PointCloudCm;
};

USTRUCT(BlueprintType)
struct REALITYENGINE_API FRETemporalFrame
{
    GENERATED_BODY()
    UPROPERTY(BlueprintReadOnly) double TimeSeconds = 0.0;
    UPROPERTY(BlueprintReadOnly) double TotalEnergyJ = 0.0;
    UPROPERTY(BlueprintReadOnly) TMap<FString, FVector> EntityLocationsCm;
    UPROPERTY(BlueprintReadOnly) TMap<FString, FQuat> EntityOrientations;
    UPROPERTY(BlueprintReadOnly) TMap<FString, FVector> EntityVelocitiesCmS;
    UPROPERTY(BlueprintReadOnly) TMap<FString, FVector> EntityAccelerationsCmS2;
    UPROPERTY(BlueprintReadOnly) TMap<FString, FVector> EntityForcesN;
};

namespace REPalette
{
    inline FLinearColor BgPrimary()   { return FLinearColor::FromSRGBColor(FColor(0x0B, 0x10, 0x18, 240)); }
    inline FLinearColor BgSecondary() { return FLinearColor::FromSRGBColor(FColor(0x15, 0x1D, 0x29, 235)); }
    inline FLinearColor Accent()      { return FLinearColor::FromSRGBColor(FColor(0x38, 0xBD, 0xF8, 255)); }
    inline FLinearColor Scientific()  { return FLinearColor::FromSRGBColor(FColor(0x2D, 0xD4, 0xBF, 255)); }
    inline FColor VelocityCyan()      { return FColor(0x38, 0xBD, 0xF8); }
    inline FColor AccelAmber()        { return FColor(0xFB, 0xBF, 0x24); }
    inline FColor ForceOrange()       { return FColor(0xFB, 0x92, 0x3C); }
    inline FColor TrajectorySim()     { return FColor(0x2D, 0xD4, 0xBF); }
}

namespace RECoords
{
    inline FVector MetersYUpToUnrealCm(const FVector& M) { return FVector(M.X * 100.0, -M.Z * 100.0, M.Y * 100.0); }
    inline FVector UnrealCmToMetersYUp(const FVector& Cm) { return FVector(Cm.X * 0.01, Cm.Z * 0.01, -Cm.Y * 0.01); }
    inline FQuat WorldWxyzToUnreal(double W, double X, double Y, double Z)
    {
        return FQuat(X, -Z, Y, W).GetNormalized();
    }
}
